import type { ChatMessage, FunctionDefinition } from "./types.js";

/**
 * Interface única de provedor. `onChunk` recebe o texto acumulado (streaming).
 * Troca de provedor = passar outra instância na próxima chamada do pipeline.
 */
export interface Provider {
  chat(
    messages: ChatMessage[],
    model: string,
    onChunk?: (accumulated: string) => void,
  ): Promise<string>;

  /** Resposta estruturada: devolve o JSON (string) dos argumentos da tool. */
  chatWithTool(
    messages: ChatMessage[],
    model: string,
    tool: FunctionDefinition,
    onChunk?: (accumulated: string) => void,
  ): Promise<string>;
}
