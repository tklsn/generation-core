import type { StructuredOptions } from "./structured.js";
import type { z } from "zod";
import type { ChatMessage, FunctionDefinition, Usage } from "../../domain/generation/types.js";

/**
 * Interface única de provedor. `onChunk` recebe o texto acumulado (streaming).
 * Troca de provedor = passar outra instância na próxima chamada do pipeline.
 */
export interface Provider {
  chat(
    messages: ChatMessage[],
    model: string,
    onChunk?: (accumulated: string) => void,
    /** Chamado com os tokens de cada requisição, quando o servidor informa. */
    onUsage?: (usage: Usage) => void,
    /** Interrompe o pedido. Provedor que o ignora só termina o pedido em andamento, e nenhum outro começa. */
    signal?: AbortSignal,
  ): Promise<string>;

  /**
   * Saída estruturada tipada: manda o JSON Schema do `schema` zod e devolve o objeto já validado.
   * Opcional: sem ele, o pacote usa `chatWithTool` + zod. Resposta inválida lança `IncompleteResponseError`
   * com `issues` (campos errados) e `value` (o que veio), para refazer só esses campos.
   */
  chatWithStructuredOutput?<T>(
    messages: ChatMessage[],
    model: string,
    schema: z.ZodType<T>,
    options?: StructuredOptions,
  ): Promise<T>;

  /** Resposta estruturada: devolve o JSON (string) dos argumentos da tool. */
  chatWithTool(
    messages: ChatMessage[],
    model: string,
    tool: FunctionDefinition,
    onChunk?: (accumulated: string) => void,
    onUsage?: (usage: Usage) => void,
    signal?: AbortSignal,
  ): Promise<string>;
}
