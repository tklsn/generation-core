import type { z } from "zod";
import { type IncompleteResponseError, MissingModelError, type OutputIssue } from "../../domain/errors.js";
import type { PromptTemplate, Usage } from "../../domain/generation/types.js";
import type { PromptCatalog } from "../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { requirePrompt } from "../../prompts/index.js";
import { UseCase } from "../UseCase.js";
import { addUsage, attemptUntilDone, type RetryOptions, safely } from "./attempts.js";
import { generatorFor } from "./generators/profile.js";
import type { GenerationSettings, Profile } from "./generators/types.js";
import { DEFAULT_LANGUAGE } from "./state.js";

export interface ArtifactRequest<T> extends RetryOptions, GenerationSettings {
  provider: Provider;
  model: string;
  /** Chave do prompt, procurada em `prompts` e depois nos do pacote (ex.: "meu-app:decisao:premissas"). */
  promptRef: string;
  /** Texto do prompt, para quem não usa um catálogo. */
  prompt?: PromptTemplate;
  /** Schema zod da saída. A resposta é validada e, se preciso, refeita só no campo ou item com problema. */
  schema: z.ZodType<T>;
  /** Regra do app sobre o artefato inteiro, já no formato do `schema`. Devolve os problemas; vazio aceita. */
  check?: (value: T) => OutputIssue[];
  /** Lista que o perfil "compact" confere com uma segunda pergunta. */
  keyList?: string;
  /** "default" (o artefato em uma chamada), "compact" (campo a campo) ou um gerador do app. */
  profile?: Profile;
  /** Nome da ferramenta enviada ao modelo. Padrão: o fim de `promptRef`, com `_` no lugar dos outros sinais. */
  name?: string;
  description?: string;
  /** Material do pedido. Entra no prompt no lugar de `%{context}%`. */
  context: string;
  /** Idioma de saída, enviado como `%{general_instructions}%` e `%{lang}%`. Padrão: "pt-BR". */
  language?: string;
  /** Catálogo do app, procurado antes dos prompts do pacote. É onde ficam os prompts que não são do pacote. */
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

export const toolName = (promptRef: string) =>
  (promptRef.split(":").at(-1) ?? promptRef).replace(/[^a-zA-Z0-9_]/g, "_").slice(0, MAX_TOOL_NAME_LENGTH) ||
  "artefato";

class GenerateArtifact<T> extends UseCase<ArtifactRequest<T>, ArtifactResult<T>> {
  async execute(request: ArtifactRequest<T>): Promise<ArtifactResult<T>> {
    const { model, promptRef, profile, prompts, locale, maxRetries, retryDelayMs, onError, signal } = request;
    if (!model) throw new MissingModelError();
    if (typeof profile !== "function") requirePrompt(request, locale, prompts);

    let total: Usage | undefined;
    const onUsage = (usage: Usage) => {
      total = addUsage(total, usage);
      request.onUsage?.(usage);
    };

    const result = await attemptUntilDone({
      key: promptRef,
      logContext: { promptRef },
      maxRetries,
      retryDelayMs,
      onError,
      signal,
      run: (feedback) => this.generate(request, onUsage, feedback),
    });
    if (!result.ok) throw result.error;
    const value = result.value as T;
    return total ? { value, usage: total } : { value };
  }

  private generate(
    request: ArtifactRequest<T>,
    onUsage: (usage: Usage) => void,
    feedback?: IncompleteResponseError,
  ): Promise<unknown> {
    const { promptRef, prompt, name, description, schema, check, keyList } = request;
    const { context, language, model, provider, prompts, params, onProgress, filters, texts, locale } = request;
    return generatorFor(request.profile)({
      artifact: {
        promptRef,
        prompt,
        name: name ?? toolName(promptRef),
        description: description ?? "",
        schema,
        check,
        keyList,
      },
      context,
      language: language ?? DEFAULT_LANGUAGE,
      model,
      provider,
      prompts,
      params,
      feedback,
      filters,
      texts,
      locale,
      onUsage,
      signal: request.signal,
      // Sem callback, continua indefinido: é o que decide entre pedir ou não streaming.
      onProgress: onProgress && ((partial) => safely("onProgress", { promptRef }, () => onProgress(partial))),
    });
  }
}

/**
 * Gera um artefato avulso, fora do pipeline: um prompt e um schema que o app define, com o mesmo tratamento dos
 * passos do pipeline (saída estruturada, reparo por campo, retentativas e a resposta ruim devolvida ao modelo).
 * Não lê nem grava estado: o app guarda o resultado onde quiser.
 * Lança o erro da última tentativa ou, se cancelado, o motivo do cancelamento; prompt inexistente e modelo ausente falham logo, sem retentar.
 */
export function generateArtifact<T>(request: ArtifactRequest<T>): Promise<ArtifactResult<T>> {
  return new GenerateArtifact<T>().execute(request);
}
