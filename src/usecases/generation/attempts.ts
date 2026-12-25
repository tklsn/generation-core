import { IncompleteResponseError } from "../../domain/errors.js";
import type { Usage } from "../../domain/generation/types.js";
import { sleep } from "../../sleep.js";

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 1500;

export interface AttemptError {
  /** Chave em `state.errors` (ex.: "requirementDocument", "bdd:<epicId>"); em `generateArtifact`, o `promptRef`. */
  key: string;
  /** Tentativa que falhou, a partir de 1. */
  attempt: number;
  attempts: number;
  willRetry: boolean;
  error: unknown;
}

export interface RetryOptions {
  /** Retentativas por artefato, além da primeira tentativa. Padrão: 2. */
  maxRetries?: number;
  /** Espera entre tentativas = retryDelayMs × nº da tentativa. Padrão: 1500. */
  retryDelayMs?: number;
  /** Chamado a cada tentativa que falha (inclusive as que serão repetidas), com o erro original e a stack. */
  onError?: (info: AttemptError) => void;
  /** Cancela a geração: interrompe o pedido em andamento e não começa outro. */
  signal?: AbortSignal;
}

/** Erro de pedido (4xx, exceto 408 e 429) ou marcado pelo provedor como definitivo não muda se repetir. */
function isRetryable(error: unknown): boolean {
  const { status, retryable } = (error ?? {}) as { status?: unknown; retryable?: unknown };
  if (retryable === false) return false;
  if (typeof status !== "number") return true;
  return status === 408 || status === 429 || status >= 500;
}

/** Resposta ruim volta ao modelo com o motivo; senão a retentativa repete o mesmo pedido. */
const feedbackOf = (error: unknown) => (error instanceof IncompleteResponseError && error.snippet ? error : undefined);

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

interface Attempts<T> extends RetryOptions {
  key: string;
  /** Identifica o pedido no console se `onError` lançar. */
  logContext: Record<string, string>;
  /** Antes de cada tentativa. Se lançar, interrompe tudo: não conta como falha da tentativa. */
  beforeEach?: () => void;
  /** `feedback` é a resposta rejeitada na tentativa anterior, para o modelo corrigir. */
  run: (feedback?: IncompleteResponseError) => Promise<T>;
  /** Depois de cada falha, antes de `onError`. */
  onFailure?: (error: unknown) => void;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * Repete `run` até dar certo, acabarem as tentativas, o erro ser definitivo ou `signal` ser cancelado.
 * Devolve o último erro, sem lançar; no cancelamento, o motivo dele, que não conta como falha.
 */
export async function attemptUntilDone<T>(options: Attempts<T>): Promise<Outcome<T>> {
  const { key, logContext, beforeEach, run, onFailure, onError, signal } = options;
  const attempts = 1 + (options.maxRetries ?? DEFAULT_MAX_RETRIES);
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  let feedback: IncompleteResponseError | undefined;
  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) return { ok: false, error: signal.reason };
    beforeEach?.();
    try {
      return { ok: true, value: await run(feedback) };
    } catch (error) {
      if (signal?.aborted) return { ok: false, error: signal.reason };
      const willRetry = attempt < attempts && isRetryable(error);
      onFailure?.(error);
      safely("onError", logContext, () => onError?.({ key, attempt, attempts, willRetry, error }));
      if (!willRetry) return { ok: false, error };
      feedback = feedbackOf(error);
    }
    await sleep(retryDelayMs * attempt, signal);
  }
}
