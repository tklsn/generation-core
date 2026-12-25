import { EpicNotFoundError } from "../../domain/errors.js";
import { transition } from "../../domain/generation/machine.js";
import { DOCUMENT_KINDS, listSteps, stepKey } from "../../domain/generation/steps.js";
import type { DocumentKind, PipelineState } from "../../domain/generation/types.js";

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

export function resetEpicArtifact(state: PipelineState, kind: "userStories" | "bdd", epicId?: string) {
  if (epicId && !state.epics.some((epic) => epic.id === epicId)) throw new EpicNotFoundError(epicId);
  for (const epic of state.epics) {
    if (epicId && epic.id !== epicId) continue;
    epic.status[kind] = transition(epic.status[kind], "RESET");
    if (kind === "bdd") delete epic.bdd;
    else epic.userStories = [];
  }
}

export function resetDocumentsFrom(state: PipelineState, first: DocumentKind) {
  for (const kind of DOCUMENT_KINDS.slice(DOCUMENT_KINDS.indexOf(first))) {
    state.status[kind] = transition(state.status[kind], "RESET");
    delete state.documents[kind];
  }
}

export function resetEpics(state: PipelineState) {
  // Os épicos somem, e os erros deles também.
  for (const step of listSteps(state)) if (step.epicId) delete state.errors[stepKey(step)];
  state.status.epics = transition(state.status.epics, "RESET");
  state.epics = [];
}
