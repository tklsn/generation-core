import { EpicNotFoundError, UnknownStepError } from "../../domain/errors.js";
import { listSteps, type StepDefinition } from "../../domain/generation/steps.js";
import type { PipelineState } from "../../domain/generation/types.js";

export const DEFAULT_LANGUAGE = "pt-BR";

export interface CreateStateInput {
  title: string;
  prompt: string;
  language?: string;
  provider?: string;
  model?: string;
  id?: string;
}

export function createState(input: CreateStateInput): PipelineState {
  return {
    id: input.id ?? crypto.randomUUID(),
    title: input.title,
    prompt: input.prompt,
    language: input.language ?? DEFAULT_LANGUAGE,
    createdAt: new Date().toISOString(),
    provider: input.provider,
    model: input.model,
    documents: {},
    epics: [],
    status: {},
    errors: {},
  };
}

/**
 * Apaga o que precisa ser refeito. Passo de projeto: ele e os de projeto seguintes. Passo por épico: só ele,
 * no épico `epicId` ou em todos.
 */
export function resetStep(state: PipelineState, definitions: readonly StepDefinition[], kind: string, epicId?: string) {
  const target = definitions.find((d) => d.kind === kind);
  if (!target) throw new UnknownStepError(kind);
  const steps = listSteps(state, definitions);
  if (target.scope === "epic") {
    if (epicId && !state.epics.some((epic) => epic.id === epicId)) throw new EpicNotFoundError(epicId);
    const chosen = steps.filter((s) => s.definition.kind === kind && (!epicId || s.epicId === epicId));
    for (const step of chosen) step.clear();
    return;
  }
  const projectSteps = steps.filter((s) => !s.epicId);
  const first = projectSteps.findIndex((s) => s.definition.kind === kind);
  for (const step of projectSteps.slice(first)) step.clear();
}
