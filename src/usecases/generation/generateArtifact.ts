import type { z } from "zod";
import { MissingModelError, PromptNotFoundError } from "../../domain/errors.js";
import type { Usage } from "../../domain/generation/types.js";
import type { PromptCatalog } from "../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { v1Catalog } from "../../prompts/index.js";
import { addUsage, attemptUntilDone, type RetryOptions, safely } from "./attempts.js";
import { generateStructured } from "./generators/structured.js";
import { DEFAULT_LANGUAGE } from "./Pipeline.js";

export interface ArtifactRequest<T> extends RetryOptions {
  provider: Provider;
  model: string;
  /** Chave do prompt, procurada em `prompts` e depois nos v1 do pacote (ex.: "meu-app:decisao:premissas"). */
  promptRef: string;
  /** Schema zod da saída. A resposta é validada e, se preciso, refeita só no campo ou item com problema. */
  schema: z.ZodType<T>;
  /** Nome da ferramenta enviada ao modelo. Padrão: o fim de `promptRef`, com `_` no lugar dos outros sinais. */
  name?: string;
  description?: string;
  /** Material do pedido. Entra no prompt no lugar de `%{context}%`. */
  context: string;
  /** Idioma de saída, enviado como `%{general_instructions}%` e `%{lang}%`. Padrão: "pt-BR". */
  language?: string;
  /** Catálogo do app, procurado antes dos v1 do pacote. É onde ficam os prompts que não são do pacote. */
  prompts?: PromptCatalog;
  /** Outros parâmetros do prompt (`%{nome}%`). Não substituem `context`, `general_instructions` nem `lang`. */
  params?: Record<string, string>;
  onProgress?: (partial: string) => void;
  /** Tokens de cada requisição, inclusive das retentativas e dos reparos. */
  onUsage?: (usage: Usage) => void;
}

export interface ArtifactResult<T> {
  value: T;
  /** Total de tokens do pedido. Ausente se o provedor não informar. */
  usage?: Usage;
}

// Limite das APIs para o nome de uma tool.
const MAX_TOOL_NAME_LENGTH = 64;

const toolName = (promptRef: string) =>
  (promptRef.split(":").at(-1) ?? promptRef).replace(/[^a-zA-Z0-9_]/g, "_").slice(0, MAX_TOOL_NAME_LENGTH) ||
  "artefato";

/**
 * Gera um artefato avulso, fora do pipeline: um prompt e um schema que o app define, com o mesmo tratamento dos
 * passos do pipeline (saída estruturada, reparo por campo, retentativas e a resposta ruim devolvida ao modelo).
 * Não lê nem grava estado: o app guarda o resultado onde quiser.
 * Lança o erro da última tentativa; prompt inexistente e modelo ausente falham logo, sem retentar.
 */
export async function generateArtifact<T>(request: ArtifactRequest<T>): Promise<ArtifactResult<T>> {
  const { promptRef, prompts, onProgress } = request;
  if (!request.model) throw new MissingModelError();
  if (!prompts?.get(promptRef) && !v1Catalog.get(promptRef)) throw new PromptNotFoundError(promptRef);

  const artifact = {
    promptRef,
    name: request.name ?? toolName(promptRef),
    description: request.description ?? "",
    schema: request.schema,
  };

  let usage: Usage | undefined;
  const onUsage = (u: Usage) => {
    usage = addUsage(usage, u);
    request.onUsage?.(u);
  };

  const result = await attemptUntilDone({
    key: promptRef,
    logContext: { promptRef },
    maxRetries: request.maxRetries,
    retryDelayMs: request.retryDelayMs,
    onError: request.onError,
    run: (feedback) =>
      generateStructured({
        artifact,
        context: request.context,
        language: request.language ?? DEFAULT_LANGUAGE,
        model: request.model,
        provider: request.provider,
        onUsage,
        prompts,
        params: request.params,
        // Sem callback, continua indefinido: é o que decide entre pedir ou não streaming.
        onProgress: onProgress && ((partial) => safely("onProgress", { promptRef }, () => onProgress(partial))),
        feedback,
      }),
  });
  if (!result.ok) throw result.error;
  const value = result.value as T;
  return usage ? { value, usage } : { value };
}
