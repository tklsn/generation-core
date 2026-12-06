import OpenAI from "openai";
import type {
  ChatCompletionChunk,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessage,
} from "openai/resources/chat/completions";
import { ModelRefusalError, ResponseTruncatedError } from "../errors.js";
import type { Provider } from "../provider.js";
import { stripNulls, toStrictSchema } from "../schema.js";
import type { ChatMessage, FunctionDefinition } from "../types.js";

// Cobre o load JIT do modelo (LM Studio) + geração de modelos de raciocínio.
export const LLM_TIMEOUT_MS = 10 * 60 * 1000;
const RETRY_DELAY_MS = 2000;

/**
 * - "json_schema": resposta restrita pelo schema (LM Studio, Ollama).
 * - "structured_outputs": `response_format` json_schema estrito de uma API externa (OpenAI e compatíveis):
 *   o schema é ajustado ao modo estrito, recusa e corte por tokens viram erro claro.
 * - "tools": function calling com tool_choice obrigatório (APIs externas).
 */
export type StructuredMode = "json_schema" | "structured_outputs" | "tools";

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
}

function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

// Durante o stream, esconde também um <think> ainda aberto.
function visibleText(text: string): string {
  const stripped = stripThinking(text);
  const open = stripped.indexOf("<think>");
  return (open >= 0 ? stripped.slice(0, open) : stripped).trim();
}

type Params = Omit<ChatCompletionCreateParamsNonStreaming, "stream">;
type Delta = ChatCompletionChunk.Choice.Delta;

// Templates de chat (ex.: Qwen) exigem ao menos uma mensagem `user`.
function ensureUserTurn(messages: ChatMessage[]): ChatMessage[] {
  if (messages.some((m) => m.role === "user")) return messages;
  return [...messages, { role: "user", content: "Execute a tarefa descrita acima." }];
}

// Apenas falhas transitórias. Timeout não é repetido (já são 10 min) e erro 4xx/500 de template também não.
function isTransient(error: unknown): boolean {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return false;
  if (error instanceof OpenAI.APIConnectionError) return true;
  if (error instanceof OpenAI.APIError) {
    return error.status === 429 || (error.status ?? 0) >= 502;
  }
  return false;
}

/** Em saída estruturada, recusa e corte por tokens são erros próprios (senão viram "JSON inválido"). */
function assertComplete(finish: string | null | undefined, refusal: string | null | undefined) {
  if (refusal) throw new ModelRefusalError(refusal);
  if (finish === "length") throw new ResponseTruncatedError();
}

export class OpenAICompatibleProvider implements Provider {
  private readonly client: OpenAI;
  private readonly retryDelayMs: number;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS;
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

  private model(model: string): string {
    return this.options.normalizeModel?.(model) ?? model;
  }

  private async request<T>(call: () => Promise<T>, canRetry: () => boolean = () => true): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!isTransient(error) || !canRetry()) throw error;
      await new Promise((r) => setTimeout(r, this.retryDelayMs));
      return call();
    }
  }

  // Sem onChunk: chamada única. Com onChunk: stream; o timeout do SDK cobre
  // só até os headers (load JIT + prompt), depois o stream corre livre.
  private async complete(
    params: Params,
    fromMessage: (message: ChatCompletionMessage | undefined) => string,
    fromDelta: (delta: Delta) => string,
    onChunk?: (accumulated: string) => void,
    structured = false,
  ): Promise<string> {
    if (!onChunk) {
      const response = await this.request(() =>
        this.client.chat.completions.create(params, { timeout: this.options.timeoutMs ?? LLM_TIMEOUT_MS }),
      );
      const choice = response.choices[0];
      if (structured) assertComplete(choice?.finish_reason, choice?.message?.refusal);
      return fromMessage(choice?.message);
    }

    let started = false;
    return this.request(
      async () => {
        const stream = await this.client.chat.completions.create(
          { ...params, stream: true },
          { timeout: this.options.timeoutMs ?? LLM_TIMEOUT_MS },
        );
        let accumulated = "";
        let finish: string | null | undefined;
        let refusal = "";
        for await (const chunk of stream) {
          finish = chunk.choices[0]?.finish_reason ?? finish;
          refusal += chunk.choices[0]?.delta?.refusal ?? "";
          const piece = fromDelta(chunk.choices[0]?.delta ?? {});
          if (!piece) continue;
          started = true;
          accumulated += piece;
          onChunk(visibleText(accumulated));
        }
        if (structured) assertComplete(finish, refusal);
        return accumulated;
      },
      () => !started,
    );
  }

  async chat(
    messages: ChatMessage[],
    model: string,
    onChunk?: (accumulated: string) => void,
  ): Promise<string> {
    const raw = await this.complete(
      { model: this.model(model), messages: ensureUserTurn(messages), temperature: 1 },
      (m) => m?.content ?? "",
      (d) => d.content ?? "",
      onChunk,
    );
    return stripThinking(raw);
  }

  async chatWithTool(
    messages: ChatMessage[],
    model: string,
    tool: FunctionDefinition,
    onChunk?: (accumulated: string) => void,
  ): Promise<string> {
    const base = { model: this.model(model), messages: ensureUserTurn(messages), temperature: 1 };

    if (this.options.structuredMode === "json_schema") {
      const raw = await this.complete(
        {
          ...base,
          response_format: {
            type: "json_schema",
            json_schema: { name: tool.name, schema: tool.parameters, strict: true },
          },
        },
        (m) => m?.content ?? "",
        (d) => d.content ?? "",
        onChunk,
      );
      return stripThinking(raw);
    }

    if (this.options.structuredMode === "structured_outputs") {
      const raw = await this.complete(
        {
          ...base,
          response_format: {
            type: "json_schema",
            json_schema: { name: tool.name, schema: toStrictSchema(tool), strict: true },
          },
        },
        (m) => m?.content ?? "",
        (d) => d.content ?? "",
        onChunk,
        true,
      );
      // Campos opcionais voltam como null no modo estrito; o pacote espera "ausente".
      return JSON.stringify(stripNulls(JSON.parse(stripThinking(raw))));
    }

    return this.complete(
      {
        ...base,
        tools: [{ type: "function", function: tool as OpenAI.FunctionDefinition }],
        tool_choice: "required",
        // Sem chamadas em paralelo: o modelo dividia o objeto em duas chamadas e os argumentos chegavam concatenados.
        parallel_tool_calls: false,
      },
      (m) => {
        const call = m?.tool_calls?.[0];
        return call?.type === "function" ? call.function.arguments : "";
      },
      (d) => d.tool_calls?.[0]?.function?.arguments ?? "",
      onChunk,
    );
  }
}
