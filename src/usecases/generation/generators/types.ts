import type { IncompleteResponseError } from "../../../domain/errors.js";
import type { ArtifactSpec } from "../../../domain/generation/steps.js";
import type { PromptLocale, Usage } from "../../../domain/generation/types.js";
import type { PromptCatalog } from "../../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../../ports/generation/Provider.js";
import type { Texts } from "../../../prompts/texts.js";

export interface Generation extends GenerationSettings {
  artifact: ArtifactSpec;
  /** Material do pedido; entra no prompt no lugar de `%{context}%`. */
  context: string;
  /** Idioma de saída. */
  language: string;
  model: string;
  provider: Provider;
  onUsage: (usage: Usage) => void;
  prompts?: PromptCatalog;
  params?: Record<string, string>;
  onProgress?: (partial: string) => void;
  signal?: AbortSignal;
  /** Resposta rejeitada na tentativa anterior, para o modelo corrigir. */
  feedback?: IncompleteResponseError;
}

/** Gera um artefato e devolve o valor já validado (`generateFrom` cuida da validação e do reparo). */
export type Generator = (generation: Generation) => Promise<unknown>;

export type Profile = "default" | "compact" | Generator;

/** Regra do app para cada texto da resposta. Devolve o motivo da recusa, ou `undefined` para aceitar. */
export type TextFilter = (text: string) => string | undefined;

/** O que o app pode ajustar em toda geração, no pipeline ou avulsa. */
export interface GenerationSettings {
  /** Somados ao detector de lixo do pacote, que vale sempre. */
  filters?: TextFilter[];
  /** Troca os textos que o pacote envia ao modelo além dos prompts. O que faltar fica em português. */
  texts?: Partial<Texts>;
  /** Idioma dos prompts, repassado ao catálogo. Padrão: "pt-BR", o único dos prompts do pacote. */
  locale?: PromptLocale;
}
