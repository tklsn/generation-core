// O que o pipeline e o `generateArtifact` têm em comum nas tentativas de uma geração.
import { IncompleteResponseError } from "../../domain/errors.js";
import type { Usage } from "../../domain/generation/types.js";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Erro de pedido (4xx) ou marcado pelo provedor como definitivo não muda se repetir. */
export function isRetryable(error: unknown): boolean {
  const { status, retryable } = (error ?? {}) as { status?: unknown; retryable?: unknown };
  if (retryable === false) return false;
  if (typeof status !== "number") return true;
  return status === 408 || status === 429 || status >= 500;
}

/** Resposta ruim volta ao modelo com o motivo; senão a retentativa repete o mesmo pedido. */
export const feedbackOf = (error: unknown) =>
  error instanceof IncompleteResponseError && error.snippet ? error : undefined;

export const addUsage = (total: Usage | undefined, { inputTokens, outputTokens }: Usage): Usage => ({
  inputTokens: (total?.inputTokens ?? 0) + inputTokens,
  outputTokens: (total?.outputTokens ?? 0) + outputTokens,
});

/** Callback de diagnóstico ou de progresso que lança não derruba a geração, mas o erro aparece. */
export function safely(name: string, context: Record<string, string>, callback: () => void) {
  try {
    callback();
  } catch (error) {
    console.error(`[generation-core] ${name} falhou`, context, error);
  }
}
