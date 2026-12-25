import OpenAI from "openai";
import type { z } from "zod";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import type { ChatMessage, FunctionDefinition, Usage } from "../../domain/generation/types.js";
import { extractJson } from "../../json.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { structuredViaTool, type StructuredOptions } from "../../ports/generation/structured.js";
import { stripNulls, toStrictSchema } from "../../schema.js";
import { assertComplete, isRejectedRequest, isTransient, REMOVABLE, type RemovablePart } from "./openai/errors.js";
import { ensureUserTurn, withoutSystem, withSchemaInText } from "./openai/messages.js";
import { stripThinking, visibleText } from "./openai/thinking.js";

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
  /** Timeout por chamada, em ms. Padrão: `LLM_TIMEOUT_MS` (10 min). */
  timeoutMs?: number;
  /** Amostragem enviada em toda chamada (ex.: temperature baixa para modelos pequenos). Padrão: nenhuma. */
  sampling?: Sampling;
  /** Sobrepõe `sampling` só em `chat` (texto livre). */
  chatSampling?: Sampling;
}

type Params = Omit<ChatCompletionCreateParamsNonStreaming, "stream">;

interface ReplyOptions {
  /** Saída estruturada: recusa e corte por tokens viram erro. */
  structured: boolean;
  onChunk?: (accumulated: string) => void;
  onUsage?: (usage: Usage) => void;
}

type Strategy = "schema" | "tool" | "toolAuto" | "text";

function report(usage: OpenAI.CompletionUsage | null | undefined, onUsage?: (usage: Usage) => void) {
  if (usage) onUsage?.({ inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens });
}

export class OpenAICompatibleProvider implements Provider {
  private readonly client: OpenAI;
  private readonly retryDelayMs: number;
  private readonly requestOptions: { timeout: number };
  /** Por modelo: a estratégia que funcionou e o que o servidor já recusou ("modelo parte"). */
  private readonly chosen = new Map<string, number>();
  private readonly removed = new Set<string>();
  private readonly strategies: Strategy[];

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
    this.requestOptions = { timeout: options.timeoutMs ?? LLM_TIMEOUT_MS };
    this.client = new OpenAI({
      baseURL: options.baseURL,
      apiKey: options.apiKey,
      defaultHeaders: options.defaultHeaders,
      fetch: options.fetch,
      maxRetries: 0,
      // O pacote roda no renderer do Electron/navegador; a chave é do usuário (BYOK).
      dangerouslyAllowBrowser: true,
    });
    this.strategies =
      options.structuredMode === "tools" ? ["tool", "toolAuto", "text"] : ["schema", "tool", "toolAuto", "text"];
  }

  private model(model: string): string {
    return this.options.normalizeModel?.(model) ?? model;
  }

  private async request<T>(call: () => Promise<T>, canRetry: () => boolean = () => true): Promise<T> {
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
      await new Promise((r) => setTimeout(r, this.retryDelayMs));
      return attempt();
    }
  }

  private refused(model: string, part: RemovablePart): boolean {
    return this.removed.has(`${model} ${part}`);
  }

  /** Uma resposta do modelo: os argumentos da tool ou, se ele ignorou a tool, o texto. */
  private complete(params: Params, reply: ReplyOptions): Promise<string> {
    const withSampling = { ...this.options.sampling, ...params };
    return reply.onChunk
      ? this.completeStreaming(withSampling, reply, reply.onChunk)
      : this.completeAtOnce(withSampling, reply);
  }

  private async completeAtOnce(params: Params, { structured, onUsage }: ReplyOptions): Promise<string> {
    const response = await this.request(() => this.client.chat.completions.create(params, this.requestOptions));
    report(response.usage, onUsage);
    const choice = response.choices[0];
    if (structured) assertComplete(choice?.finish_reason, choice?.message?.refusal);
    const call = choice?.message?.tool_calls?.[0];
    return (call?.type === "function" && call.function.arguments) || choice?.message?.content || "";
  }

  // O timeout do SDK cobre só até os headers (load JIT + prompt); depois o stream corre livre.
  private async completeStreaming(
    params: Params,
    { structured, onUsage }: ReplyOptions,
    onChunk: (accumulated: string) => void,
  ): Promise<string> {
    // Depois do primeiro texto não dá para repetir: quem chama já recebeu parte da resposta.
    let started = false;

    const readStream = async () => {
      // Em stream, o servidor só manda os tokens se for pedido.
      const askUsage = onUsage && !this.refused(params.model, "stream_options");
      const stream = await this.client.chat.completions.create(
        { ...params, stream: true, ...(askUsage ? { stream_options: { include_usage: true } } : {}) },
        this.requestOptions,
      );
      let args = "";
      let content = "";
      let refusal = "";
      let finish: string | null | undefined;
      for await (const chunk of stream) {
        report(chunk.usage, onUsage);
        const choice = chunk.choices[0];
        finish = choice?.finish_reason ?? finish;
        refusal += choice?.delta?.refusal ?? "";
        const argsPiece = choice?.delta?.tool_calls?.[0]?.function?.arguments ?? "";
        const contentPiece = choice?.delta?.content ?? "";
        if (!argsPiece && !contentPiece) continue;
        started = true;
        args += argsPiece;
        content += contentPiece;
        onChunk(visibleText(args || content));
      }
      if (structured) assertComplete(finish, refusal);
      return args || content;
    };

    return this.request(readStream, () => !started);
  }

  /** Envia; se o servidor recusar uma parte do pedido que dá para tirar, tira e envia de novo. */
  private async adapting(model: string, send: () => Promise<string>): Promise<string> {
    // O que já faltava neste envio; outro pedido em paralelo pode tirar mais partes antes da resposta.
    const removedBefore = new Set(this.removed);
    try {
      return await send();
    } catch (error) {
      if (!isRejectedRequest(error)) throw error;
      const { message } = error as Error;
      const parts = Object.keys(REMOVABLE) as RemovablePart[];
      const part = parts.find((name) => !removedBefore.has(`${model} ${name}`) && REMOVABLE[name].test(message));
      if (!part) throw error;
      this.removed.add(`${model} ${part}`);
      return this.adapting(model, send);
    }
  }

  private turns(model: string, messages: ChatMessage[]): ChatMessage[] {
    const turns = ensureUserTurn(messages);
    return this.refused(model, "system") ? withoutSystem(turns) : turns;
  }

  private params(strategy: Strategy, model: string, messages: ChatMessage[], tool: FunctionDefinition): Params {
    const turns = this.turns(model, messages);
    if (strategy === "text") return { model, messages: withSchemaInText(turns, tool) };
    if (strategy === "schema") {
      const schema = this.options.structuredMode === "structured_outputs" ? toStrictSchema(tool) : tool.parameters;
      return {
        model,
        messages: turns,
        response_format: { type: "json_schema", json_schema: { name: tool.name, schema, strict: true } },
      };
    }
    return {
      model,
      messages: turns,
      tools: [{ type: "function", function: tool as OpenAI.FunctionDefinition }],
      tool_choice: strategy === "tool" ? "required" : "auto",
      // Sem chamadas em paralelo: o modelo dividia o objeto em duas chamadas e os argumentos chegavam concatenados.
      ...(this.refused(model, "parallel_tool_calls") ? {} : { parallel_tool_calls: false }),
    };
  }

  async chat(
    messages: ChatMessage[],
    model: string,
    onChunk?: (accumulated: string) => void,
    onUsage?: (usage: Usage) => void,
  ): Promise<string> {
    const name = this.model(model);
    const params = () => ({ ...this.options.chatSampling, model: name, messages: this.turns(name, messages) });
    const send = () => this.complete(params(), { structured: false, onChunk, onUsage });
    return stripThinking(await this.adapting(name, send));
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
  ): Promise<string> {
    const name = this.model(model);
    let firstError: unknown;

    for (let i = this.chosen.get(name) ?? 0; i < this.strategies.length; i++) {
      const strategy = this.strategies[i]!;
      try {
        const send = () =>
          this.complete(this.params(strategy, name, messages, tool), { structured: true, onChunk, onUsage });
        const raw = stripThinking(await this.adapting(name, send));
        this.chosen.set(name, i);
        const json = extractJson(raw);
        if (!json) return raw;
        const strict = strategy === "schema" && this.options.structuredMode === "structured_outputs";
        return strict ? JSON.stringify(stripNulls(JSON.parse(json))) : json;
      } catch (error) {
        if (!isRejectedRequest(error)) throw error;
        firstError ??= error;
      }
    }
    // O primeiro erro é o que explica a causa (modelo inexistente, contexto grande demais...).
    throw firstError;
  }
}
