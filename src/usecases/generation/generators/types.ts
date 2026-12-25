import type { IncompleteResponseError } from "../../../domain/errors.js";
import type { ContextMode, Step } from "../../../domain/generation/steps.js";
import type { PipelineState, Usage } from "../../../domain/generation/types.js";
import type { PromptCatalog } from "../../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../../ports/generation/Provider.js";

export interface Generation {
  state: PipelineState;
  step: Step;
  model: string;
  provider: Provider;
  onUsage: (usage: Usage) => void;
  contextMode?: ContextMode;
  prompts?: PromptCatalog;
  params?: Record<string, string>;
  onProgress?: (partial: string) => void;
  /** Resposta rejeitada na tentativa anterior, para o modelo corrigir. */
  feedback?: IncompleteResponseError;
}

export type Generator = (generation: Generation) => Promise<unknown>;
