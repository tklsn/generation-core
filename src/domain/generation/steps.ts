import type { z } from "zod";
import { type Bdd, type EpicList, OUTPUTS, type StoryList } from "./schemas.js";
import type { AIStatus, ArtifactKind, DocumentKind, Epic, PipelineState, UserStory } from "./types.js";

/**
 * Como cada passo monta o contexto (D4):
 * - "accumulated": o prompt + todos os artefatos anteriores (comportamento do D.E.C.K).
 * - "previous": só o artefato imediatamente anterior (comportamento do sofia-engine).
 */
export type ContextMode = "accumulated" | "previous";

type DocumentInput = "prompt" | DocumentKind;

interface DocumentStep {
  kind: DocumentKind;
  promptRef: string;
  accumulated: DocumentInput[];
  previous: DocumentInput[];
}

/** Ordem de geração dos documentos. Fonte: deck/.../ArtifactEngineAdapter.ts e sofia-engine/.../ArtifactEngineAdapter.ts */
export const DOCUMENT_STEPS: DocumentStep[] = [
  {
    kind: "expandedPrompt",
    promptRef: "sofia:starter:expand-prompt",
    accumulated: ["prompt"],
    previous: ["prompt"],
  },
  {
    kind: "requirementDocument",
    promptRef: "sofia:starter:requirement-document",
    accumulated: ["prompt", "expandedPrompt"],
    previous: ["expandedPrompt"],
  },
  {
    kind: "projectPlan",
    promptRef: "sofia:starter:project-plan",
    accumulated: ["prompt", "expandedPrompt", "requirementDocument"],
    previous: ["requirementDocument"],
  },
  {
    kind: "projectScope",
    promptRef: "sofia:starter:project-scope",
    accumulated: ["prompt", "expandedPrompt", "requirementDocument", "projectPlan"],
    previous: ["projectPlan"],
  },
  {
    kind: "projectArchitecture",
    promptRef: "sofia:starter:project-architecture",
    accumulated: ["prompt", "expandedPrompt", "requirementDocument", "projectPlan", "projectScope"],
    previous: ["projectScope"],
  },
];

export const DOCUMENT_KINDS = DOCUMENT_STEPS.map((s) => s.kind);

const EPICS_STEP = {
  promptRef: "sofia:starter:epic-map",
  accumulated: ["prompt", ...DOCUMENT_KINDS] as DocumentInput[],
  previous: ["expandedPrompt"] as DocumentInput[],
};

type EpicInput = "description" | "features" | "bdd";

const USER_STORIES_STEP = {
  promptRef: "sofia:starter:user-stories",
  accumulated: ["description", "features", "bdd"] as EpicInput[],
  previous: ["description"] as EpicInput[],
};

const BDD_STEP = {
  promptRef: "sofia:starter:map-bdd",
  accumulated: ["description", "features"] as EpicInput[],
  previous: ["description"] as EpicInput[],
};

/** Um passo executável do pipeline. Sem `epicId`, é do projeto: se falhar, o pipeline para. */
export interface Step {
  kind: ArtifactKind;
  epicId?: string;
  statuses: Partial<Record<ArtifactKind, AIStatus>>;
  promptRef: string;
  name: string;
  description: string;
  schema: z.ZodType;
  context: (mode: ContextMode) => string;
  save: (value: unknown) => void;
}

export const stepKey = ({ kind, epicId }: Step) => (epicId ? `${kind}:${epicId}` : kind);

function contextPart(value: unknown): unknown {
  if (Array.isArray(value)) return value.join("\n");
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return value;
}

function joinContext(parts: unknown[]): string {
  return parts.map(contextPart).filter(Boolean).join("\n\n");
}

const output = (promptRef: string) => OUTPUTS[promptRef as keyof typeof OUTPUTS];

function projectStep(
  state: PipelineState,
  kind: DocumentKind | "epics",
  def: Pick<DocumentStep, "promptRef" | "accumulated" | "previous">,
  save: Step["save"],
): Step {
  return {
    kind,
    statuses: state.status,
    promptRef: def.promptRef,
    ...output(def.promptRef),
    context: (mode) => joinContext(def[mode].map((k) => (k === "prompt" ? state.prompt : state.documents[k]))),
    save,
  };
}

function saveEpics(state: PipelineState, value: EpicList) {
  state.epics = value.epics.map<Epic>((e) => ({
    id: crypto.randomUUID(),
    ...e,
    userStories: [],
    status: {},
  }));
}

function readStories(value: StoryList): UserStory[] {
  return value.user_stories.map(({ subtasks, ...story }) => ({
    id: crypto.randomUUID(),
    ...story,
    ...(subtasks.length > 0 ? { subtasks } : {}),
  }));
}

function epicStep(epic: Epic, kind: "bdd" | "userStories"): Step {
  const def = kind === "bdd" ? BDD_STEP : USER_STORIES_STEP;
  return {
    kind,
    epicId: epic.id,
    statuses: epic.status,
    promptRef: def.promptRef,
    ...output(def.promptRef),
    context: (mode) => joinContext(def[mode].map((k) => epic[k])),
    save: (value) => {
      if (kind === "bdd") epic.bdd = value as Bdd;
      else epic.userStories = readStories(value as StoryList);
    },
  };
}

/**
 * Todos os passos, na ordem de execução. Os de épico só aparecem depois que os épicos existem.
 * Todo o BDD vem antes das histórias, porque as histórias usam o BDD como contexto.
 */
export function listSteps(state: PipelineState): Step[] {
  const documents = DOCUMENT_STEPS.map((def) =>
    projectStep(state, def.kind, def, (v) => ((state.documents as Record<string, unknown>)[def.kind] = v)),
  );
  return [
    ...documents,
    projectStep(state, "epics", EPICS_STEP, (v) => saveEpics(state, v as EpicList)),
    ...state.epics.map((e) => epicStep(e, "bdd")),
    ...state.epics.map((e) => epicStep(e, "userStories")),
  ];
}
