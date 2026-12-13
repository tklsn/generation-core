import type { z } from "zod";
import { type Bdd, type EpicList, OUTPUTS, type StoryList } from "./schemas.js";
import type { AIStatus, ArtifactKind, DocumentKind, Epic, PipelineState, UserStory } from "./types.js";

/**
 * Como cada passo monta o contexto (D4):
 * - "accumulated": o prompt + todos os artefatos anteriores (comportamento do D.E.C.K).
 * - "previous": só o artefato imediatamente anterior (comportamento do sofia-engine).
 */
export type ContextMode = "accumulated" | "previous";

export type DocumentInput = "prompt" | DocumentKind;

export interface DocumentStep {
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

export const EPICS_STEP = {
  promptRef: "sofia:starter:epic-map",
  accumulated: ["prompt", ...DOCUMENT_KINDS] as DocumentInput[],
  previous: ["expandedPrompt"] as DocumentInput[],
};

export type EpicInput = "description" | "features" | "bdd";

export const USER_STORIES_STEP = {
  promptRef: "sofia:starter:user-stories",
  accumulated: ["description", "features", "bdd"] as EpicInput[],
  previous: ["description"] as EpicInput[],
};

export const BDD_STEP = {
  promptRef: "sofia:starter:map-bdd",
  accumulated: ["description", "features"] as EpicInput[],
  previous: ["description"] as EpicInput[],
};

/** Um passo executável do pipeline. Sem `epicId`, é do projeto: se falhar, o pipeline para. */
export interface Step {
  kind: ArtifactKind;
  epicId?: string;
  /** Onde o status deste passo mora: `statuses[kind]`. */
  statuses: Partial<Record<ArtifactKind, AIStatus>>;
  promptRef: string;
  /** Nome e descrição da tool enviados ao modelo, e o schema zod que valida e tipa a saída. */
  name: string;
  description: string;
  schema: z.ZodType;
  context: (mode: ContextMode) => string;
  /** Grava no estado o objeto já validado. */
  save: (value: unknown) => void;
}

/** Chave do passo em `state.errors`. */
export const stepKey = ({ kind, epicId }: Step) => (epicId ? `${kind}:${epicId}` : kind);

const text = (v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? JSON.stringify(v) : v);

function joinContext(parts: unknown[]): string {
  return parts
    .map((v) => text(Array.isArray(v) ? v.join("\n") : v))
    .filter(Boolean)
    .join("\n\n");
}

const output = (promptRef: string) => OUTPUTS[promptRef as keyof typeof OUTPUTS];

function projectStep(
  state: PipelineState,
  kind: DocumentKind | "epics",
  def: Pick<DocumentStep, "promptRef" | "accumulated" | "previous">,
  save: Step["save"],
): Step {
  const { name, description, schema } = output(def.promptRef);
  return {
    kind,
    statuses: state.status,
    promptRef: def.promptRef,
    name,
    description,
    schema,
    context: (mode) => joinContext(def[mode].map((k) => (k === "prompt" ? state.prompt : state.documents[k]))),
    save,
  };
}

function saveEpics(state: PipelineState, value: EpicList) {
  state.epics = value.epics.map<Epic>((e) => ({
    id: crypto.randomUUID(),
    name: e.name,
    description: e.description,
    features: e.features,
    userStories: [],
    status: {},
  }));
}

function readStories(value: StoryList): UserStory[] {
  return value.user_stories.map((s) => ({
    id: crypto.randomUUID(),
    title: s.title,
    description: s.description,
    acceptanceCriteria: s.acceptanceCriteria,
    ...(s.subtasks.length > 0 ? { subtasks: s.subtasks } : {}),
  }));
}

function epicStep(epic: Epic, kind: "bdd" | "userStories"): Step {
  const def = kind === "bdd" ? BDD_STEP : USER_STORIES_STEP;
  const { name, description, schema } = output(def.promptRef);
  return {
    kind,
    epicId: epic.id,
    statuses: epic.status,
    promptRef: def.promptRef,
    name,
    description,
    schema,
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
