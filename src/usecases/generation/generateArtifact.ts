import type { z } from "zod";
import { IncompleteResponseError, MissingModelError, PromptNotFoundError } from "../../domain/errors.js";
import type { Step } from "../../domain/generation/steps.js";
import type { ArtifactKind, Usage } from "../../domain/generation/types.js";
import type { PromptCatalog } from "../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { v1Catalog } from "../../prompts/index.js";
import { generateStructured } from "./generators/structured.js";
import { type AttemptError, createState, isRetryable } from "./Pipeline.js";

export interface ArtifactRequest<T> {
  provider: Provider;
  model: string;
  /** Chave do prompt, procurada em `prompts` e depois nos v1 do pacote (ex.: "meu-app:decisao:premissas"). */
  promptRef: string;
  /** Schema zod da saída. A resposta é validada e, se preciso, refeita só no campo ou item com problema. */
  schema: z.ZodType<T>;
  /** Nome da ferramenta enviada ao modelo. Padrão: o fim de `promptRef`, com `_` no lugar dos outros sinais. */
  name?: string;
  /** Descrição da ferramenta. */
  description?: string;
  /** Material do pedido. Entra no prompt no lugar de `%{context}%`. */
  context: string;
  /** Idioma de saída, enviado como `%{general_instructions}%` e `%{lang}%`. Padrão: "pt-BR". */
  language?: string;
  /** Catálogo do app, procurado antes dos v1 do pacote. É onde ficam os prompts que não são do pacote. */
  prompts?: PromptCatalog;
  /** Outros parâmetros do prompt (`%{nome}%`). Não substituem `context`, `general_instructions` nem `lang`. */
  params?: Record<string, string>;
  /** Retentativas além da primeira tentativa. Padrão: 2, como no pipeline. */
  maxRetries?: number;
  /** Espera entre tentativas = retryDelayMs × nº da tentativa. Padrão: 1500. */
  retryDelayMs?: number;
  /** Texto parcial (streaming). */
  onProgress?: (partial: string) => void;
  /** Tokens de cada requisição, inclusive das retentativas e dos reparos. */
  onUsage?: (usage: Usage) => void;
  /** Cada tentativa que falha; `key` é o `promptRef`. */
  onError?: (info: AttemptError) => void;
}

export interface ArtifactResult<T> {
  value: T;
  /** Total de tokens do pedido. Ausente se o provedor não informar. */
  usage?: Usage;
}

const toolName = (promptRef: string) =>
  (promptRef.split(":").at(-1) ?? promptRef).replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 64) || "artefato";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Gera um artefato avulso, fora do pipeline: um prompt e um schema que o app define, com o mesmo tratamento dos
 * passos do pipeline (saída estruturada, reparo por campo, retentativas e a resposta ruim devolvida ao modelo).
 * Não lê nem grava estado: o app guarda o resultado onde quiser.
 * Lança o erro da última tentativa; prompt inexistente e modelo ausente falham logo, sem retentar.
 */
export async function generateArtifact<T>(request: ArtifactRequest<T>): Promise<ArtifactResult<T>> {
  const { promptRef, prompts } = request;
  if (!request.model) throw new MissingModelError();
  if (!prompts?.get(promptRef) && !v1Catalog.get(promptRef)) throw new PromptNotFoundError(promptRef);

  const state = createState({ title: "", prompt: "", language: request.language });
  const step: Step = {
    // Só o pipeline lê `kind` e `statuses`; aqui servem para o gerador montar o pedido.
    kind: promptRef as ArtifactKind,
    statuses: {},
    promptRef,
    name: request.name ?? toolName(promptRef),
    description: request.description ?? "",
    schema: request.schema,
    context: () => request.context,
    save: () => {},
  };

  let usage: Usage | undefined;
  const onUsage = (u: Usage) => {
    usage = {
      inputTokens: (usage?.inputTokens ?? 0) + u.inputTokens,
      outputTokens: (usage?.outputTokens ?? 0) + u.outputTokens,
    };
    request.onUsage?.(u);
  };

  const max = request.maxRetries ?? 2;
  const delay = request.retryDelayMs ?? 1500;
  let feedback: IncompleteResponseError | undefined;
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0) await sleep(delay * attempt);
    try {
      const value = (await generateStructured({
        state,
        step,
        model: request.model,
        provider: request.provider,
        onUsage,
        prompts,
        params: request.params,
        onProgress: request.onProgress,
        feedback,
      })) as T;
      return usage ? { value, usage } : { value };
    } catch (error) {
      // Resposta ruim volta ao modelo com o motivo; senão a retentativa repete o mesmo pedido.
      feedback = error instanceof IncompleteResponseError && error.snippet ? error : undefined;
      const willRetry = attempt < max && isRetryable(error);
      try {
        request.onError?.({ key: promptRef, attempt: attempt + 1, attempts: max + 1, willRetry, error });
      } catch (callbackError) {
        console.error("[generation-core] onError falhou", { promptRef }, callbackError);
      }
      if (!willRetry) throw error;
    }
  }
}
