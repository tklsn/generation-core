import type { IncompleteResponseError } from "../../../domain/errors.js";
import type { ContextMode, Step } from "../../../domain/generation/steps.js";
import type { PipelineState, Usage } from "../../../domain/generation/types.js";
import type { Provider } from "../../../ports/generation/Provider.js";

/** Tudo o que um gerador precisa para produzir o artefato de um passo. */
export interface Generation {
  state: PipelineState;
  step: Step;
  model: string;
  provider: Provider;
  /** Soma os tokens de cada requisição no estado. */
  onUsage: (usage: Usage) => void;
  contextMode?: ContextMode;
  /** Texto parcial (streaming). */
  onProgress?: (partial: string) => void;
  /** Resposta rejeitada na tentativa anterior, para o modelo corrigir. */
  feedback?: IncompleteResponseError;
}

/** Um perfil de geração: devolve o objeto do passo (ainda sem validar o molde copiado). */
export type Generator = (generation: Generation) => Promise<unknown>;
