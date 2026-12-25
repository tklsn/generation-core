import type { IncompleteResponseError } from "../../../domain/errors.js";
import type { ArtifactSpec } from "../../../domain/generation/steps.js";
import type { Usage } from "../../../domain/generation/types.js";
import type { PromptCatalog } from "../../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../../ports/generation/Provider.js";

export interface Generation {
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

export type Generator = (generation: Generation) => Promise<unknown>;
