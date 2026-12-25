import OpenAI from "openai";
import type { z } from "zod";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import type { ChatMessage, FunctionDefinition, Usage } from "../../domain/generation/types.js";
import { extractJson } from "../../json.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { structuredViaTool, type StructuredOptions } from "../../ports/generation/structured.js";
import { stripNulls, toStrictSchema } from "../../schema.js";
import { sleep } from "../../sleep.js";
import {
  assertComplete,
  isRejectedRequest,
  isTransient,
  REMOVABLE,
  type RemovablePart,
  requestedWaitMs,
} from "./openai/errors.js";
import { stopWhenIdle } from "./openai/idle.js";
import { ensureUserTurn, withoutSystem, withSchemaInText } from "./openai/messages.js";
import { readResponse, readStream, type Reply } from "./openai/reply.js";
import { stripThinking } from "./openai/thinking.js";

// Cobre o load JIT do modelo (LM Studio) + geração de modelos de raciocínio.
const LLM_TIMEOUT_MS = 10 * 60 * 1000;
const RETRY_DELAY_MS = 2000;

/**
 * Modo preferido; se o servidor recusar o pedido, cai para os seguintes (schema → tool → tool "auto" → só texto).
 * - "json_schema": resposta restrita pelo schema (LM Studio, Ollama).
 * - "structured_outputs": `response_format` json_schema estrito de uma API externa (OpenAI e compatíveis):
 *   o schema é ajustado ao modo estrito, recusa e corte por tokens viram erro claro.
 * - "tools": function calling com tool_choice obrigatório (APIs externas).
 */
type StructuredMode = "json_schema" | "structured_outputs" | "tools";

type Sampling = { temperature?: number; frequency_penalty?: number; max_tokens?: number };

export interface OpenAICompatibleOptions {
  baseURL: string;
  apiKey: string;
  structuredMode: StructuredMode;
  defaultHeaders?: Record<string, string>;
  normalizeModel?: (model: string) => string;
  /** Para testes ou ambientes sem `fetch` global. */
  fetch?: typeof fetch;
  retryDelayMs?: number;
  /** Timeout até a resposta começar e, em stream, entre um pedaço e outro, em ms. Padrão: `LLM_TIMEOUT_MS` (10 min). */
  timeoutMs?: number;
  /** Amostragem enviada em toda chamada (ex.: temperature baixa para modelos pequenos). Padrão: nenhuma. */
  sampling?: Sampling;
  /** Sobrepõe `sampling` só em `chat` (texto livre). */
  chatSampling?: Sampling;
}

type Params = Omit<ChatCompletionCreateParamsNonStreaming, "stream">;

/** Como pedir o JSON ao modelo. "strictSchema" é o "schema" ajustado ao modo estrito da OpenAI. */
type Strategy = "schema" | "strictSchema" | "tool" | "toolAuto" | "text";

const STRATEGIES: Record<StructuredMode, Strategy[]> = {
  json_schema: ["schema", "tool", "toolAuto", "text"],
  structured_outputs: ["strictSchema", "tool", "toolAuto", "text"],
  tools: ["tool", "toolAuto", "text"],
};

/** O que já se aprendeu sobre um modelo, para não repetir pedidos que o servidor recusa. */
interface ModelMemory {
  /** Posição, em `STRATEGIES`, da estratégia que funcionou. */
  strategyIndex: number;
  refusedParts: Set<RemovablePart>;
}

interface ReplyOptions {
  /** Saída estruturada: recusa e corte por tokens viram erro. */
  structured: boolean;
  onChunk?: (accumulated: string) => void;
  onUsage?: (usage: Usage) => void;
  signal?: AbortSignal;
}

/** O JSON da resposta; sem JSON, devolve o texto como veio e quem chama decide. */
function structuredResult(text: string, strategy: Strategy, tool: FunctionDefinition): string {
  const json = extractJson(text);
  if (!json) return text;
  // No modo estrito todo campo é obrigatório, e o modelo preenche os opcionais com null.
  return strategy === "strictSchema" ? JSON.stringify(stripNulls(JSON.parse(json), tool.parameters)) : json;
}

/**
 * Um pedido passa por três recuperações, da mais externa para a mais interna:
 * 1. `chatWithTool`: o servidor recusou o formato → próxima estratégia de `STRATEGIES`.
 * 2. `ask`: o servidor recusou uma parte opcional (`REMOVABLE`) → mesmo pedido sem ela.
 * 3. `retryOnce`: falha transitória (rede, 429, 502+) → mesmo pedido, uma vez.
 */
export class OpenAICompatibleProvider implements Provider {
  private readonly client: OpenAI;
  private readonly retryDelayMs: number;
  private readonly timeoutMs: number;
  private readonly memories = new Map<string, ModelMemory>();

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
    this.timeoutMs = options.timeoutMs ?? LLM_TIMEOUT_MS;
    this.client = new OpenAI({
      baseURL: options.baseURL,
      apiKey: options.apiKey,
      defaultHeaders: options.defaultHeaders,
      fetch: options.fetch,
      maxRetries: 0,
      // O pacote roda no renderer do Electron/navegador; a chave é do usuário (BYOK).
      dangerouslyAllowBrowser: true,
    });
  }

  async chat(
    messages: ChatMessage[],
    model: string,
    onChunk?: (accumulated: string) => void,
    onUsage?: (usage: Usage) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const name = this.normalizedModel(model);
    const buildParams = () => ({ ...this.options.chatSampling, model: name, messages: this.turnsFor(name, messages) });
    return this.ask(name, buildParams, { structured: false, onChunk, onUsage, signal });
  }

  chatWithStructuredOutput<T>(
    messages: ChatMessage[],
    model: string,
    schema: z.ZodType<T>,
    options?: StructuredOptions,
  ): Promise<T> {
    return structuredViaTool(this, messages, model, schema, options);
  }

  async chatWithTool(
    messages: ChatMessage[],
    model: string,
    tool: FunctionDefinition,
    onChunk?: (accumulated: string) => void,
    onUsage?: (usage: Usage) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const name = this.normalizedModel(model);
    const memory = this.memoryOf(name);
    const strategies = STRATEGIES[this.options.structuredMode];
    let firstError: unknown;

    for (let i = memory.strategyIndex; i < strategies.length; i++) {
      const strategy = strategies[i]!;
      const buildParams = () => this.structuredParams(strategy, name, messages, tool);
      try {
        const text = await this.ask(name, buildParams, { structured: true, onChunk, onUsage, signal });
        memory.strategyIndex = i;
        return structuredResult(text, strategy, tool);
      } catch (error) {
        if (!isRejectedRequest(error)) throw error;
        firstError ??= error;
      }
    }
    // O primeiro erro é o que explica a causa (modelo inexistente, contexto grande demais...).
    throw firstError;
  }

  private normalizedModel(model: string): string {
    return this.options.normalizeModel?.(model) ?? model;
  }

  private memoryOf(model: string): ModelMemory {
    let memory = this.memories.get(model);
    if (!memory) {
      memory = { strategyIndex: 0, refusedParts: new Set() };
      this.memories.set(model, memory);
    }
    return memory;
  }

  private turnsFor(model: string, messages: ChatMessage[]): ChatMessage[] {
    const turns = ensureUserTurn(messages);
    return this.memoryOf(model).refusedParts.has("system") ? withoutSystem(turns) : turns;
  }

  private structuredParams(
    strategy: Strategy,
    model: string,
    messages: ChatMessage[],
    tool: FunctionDefinition,
  ): Params {
    const turns = this.turnsFor(model, messages);
    switch (strategy) {
      case "text":
        return { model, messages: withSchemaInText(turns, tool) };
      case "schema":
      case "strictSchema": {
        const schema = strategy === "strictSchema" ? toStrictSchema(tool) : tool.parameters;
        return {
          model,
          messages: turns,
          response_format: { type: "json_schema", json_schema: { name: tool.name, schema, strict: true } },
        };
      }
      case "tool":
      case "toolAuto":
        return {
          model,
          messages: turns,
          tools: [{ type: "function", function: tool as OpenAI.FunctionDefinition }],
          tool_choice: strategy === "tool" ? "required" : "auto",
          // Sem chamadas em paralelo: o modelo dividia o objeto em duas chamadas e os argumentos chegavam concatenados.
          ...(this.memoryOf(model).refusedParts.has("parallel_tool_calls") ? {} : { parallel_tool_calls: false }),
        };
    }
  }

  /**
   * Envia o pedido e devolve o texto da resposta. Se o servidor recusar uma parte que dá para tirar, anota e
   * envia de novo; `buildParams` é uma função porque o pedido muda conforme o que já foi recusado.
   */
  private async ask(model: string, buildParams: () => Params, options: ReplyOptions): Promise<string> {
    const { refusedParts } = this.memoryOf(model);
    // O que já faltava neste envio; outro pedido em paralelo pode tirar mais partes antes da resposta.
    const refusedBefore = new Set(refusedParts);
    try {
      return stripThinking(await this.complete(buildParams(), options));
    } catch (error) {
      if (!isRejectedRequest(error)) throw error;
      const { message } = error as Error;
      const parts = Object.keys(REMOVABLE) as RemovablePart[];
      const refused = parts.find((part) => !refusedBefore.has(part) && REMOVABLE[part].test(message));
      if (!refused) throw error;
      refusedParts.add(refused);
      return this.ask(model, buildParams, options);
    }
  }

  /** Os argumentos da tool ou, se o modelo a ignorou, o texto. */
  private async complete(params: Params, { structured, onChunk, onUsage, signal }: ReplyOptions): Promise<string> {
    const withSampling = { ...this.options.sampling, ...params };
    const reply = onChunk
      ? await this.replyInStream(withSampling, onChunk, onUsage, signal)
      : await this.replyAtOnce(withSampling, onUsage, signal);
    if (structured) assertComplete(reply.finishReason, reply.refusal);
    return reply.toolArguments || reply.content;
  }

  private async replyAtOnce(params: Params, onUsage: ReplyOptions["onUsage"], signal?: AbortSignal): Promise<Reply> {
    const send = () => this.client.chat.completions.create(params, { timeout: this.timeoutMs, signal });
    const response = await this.retryOnce(send, signal);
    return readResponse(response, onUsage);
  }

  // O timeout do SDK cobre só até os headers (load JIT + prompt); depois vale o limite de `stopWhenIdle`.
  private async replyInStream(
    params: Params,
    onChunk: (accumulated: string) => void,
    onUsage: ReplyOptions["onUsage"],
    signal?: AbortSignal,
  ): Promise<Reply> {
    // Depois do primeiro texto não dá para repetir: quem chama já recebeu parte da resposta.
    let started = false;
    const onText = (accumulated: string) => {
      started = true;
      onChunk(accumulated);
    };

    const readReply = async () => {
      // Em stream, o servidor só manda os tokens se for pedido.
      const askUsage = onUsage && !this.memoryOf(params.model).refusedParts.has("stream_options");
      const stream = await this.client.chat.completions.create(
        { ...params, stream: true, ...(askUsage ? { stream_options: { include_usage: true } } : {}) },
        { timeout: this.timeoutMs, signal },
      );
      const reply = await readStream(stopWhenIdle(stream, this.timeoutMs), onText, onUsage);
      // O SDK encerra o stream cancelado sem erro, e a resposta pela metade passaria por completa.
      signal?.throwIfAborted();
      return reply;
    };

    return this.retryOnce(readReply, signal, () => !started);
  }

  private async retryOnce<T>(call: () => Promise<T>, signal?: AbortSignal, canRetry = () => true): Promise<T> {
    const attempt = () =>
      call().catch((error) => {
        // O pipeline não deve repetir um timeout (já foram 10 min).
        if (error instanceof OpenAI.APIConnectionTimeoutError) Object.assign(error, { retryable: false });
        throw error;
      });
    try {
      return await attempt();
    } catch (error) {
      if (!isTransient(error) || !canRetry()) throw error;
      await sleep(Math.max(this.retryDelayMs, requestedWaitMs(error) ?? 0), signal);
      return attempt();
    }
  }
}
