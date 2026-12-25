import type { z } from "zod";
import type { OutputIssue } from "../errors.js";
import { type Bdd, type EpicList, OUTPUTS, type StoryList } from "./schemas.js";
import {
  type AIStatus,
  type ArtifactKind,
  DOCUMENT_KIND_VALUES,
  type DocumentKind,
  type Epic,
  type PipelineState,
  type PromptTemplate,
  type UserStory,
} from "./types.js";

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

const DOCUMENT_PROMPTS: Record<DocumentKind, keyof typeof OUTPUTS> = {
  expandedPrompt: "sofia:starter:expand-prompt",
  requirementDocument: "sofia:starter:requirement-document",
  projectPlan: "sofia:starter:project-plan",
  projectScope: "sofia:starter:project-scope",
  projectArchitecture: "sofia:starter:project-architecture",
};

export const documentSchema = (kind: DocumentKind): z.ZodType => OUTPUTS[DOCUMENT_PROMPTS[kind]].schema;

/** Ordem de geração dos documentos. Fonte: deck/.../ArtifactEngineAdapter.ts e sofia-engine/.../ArtifactEngineAdapter.ts */
export const DOCUMENT_STEPS: DocumentStep[] = DOCUMENT_KIND_VALUES.map((kind, i) => {
  const before: DocumentInput[] = ["prompt", ...DOCUMENT_KIND_VALUES.slice(0, i)];
  return { kind, promptRef: DOCUMENT_PROMPTS[kind], accumulated: before, previous: before.slice(-1) };
});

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

/** O que pedir ao modelo: o prompt, a tool e o formato da saída. */
export interface ArtifactSpec {
  promptRef: string;
  name: string;
  description: string;
  schema: z.ZodType;
  /** Texto do prompt, para quem não usa um catálogo. O catálogo do app, se tiver a chave `promptRef`, vale mais. */
  prompt?: PromptTemplate;
  /** Regra do app sobre o artefato inteiro, já no formato do `schema`. Devolve os problemas; vazio aceita. */
  check?(value: any): OutputIssue[];
  /** Lista que o perfil "compact" confere com uma segunda pergunta. */
  keyList?: string;
}

/** Um passo do pipeline, antes de ser ligado a um projeto. */
export interface StepDefinition extends ArtifactSpec {
  /** Nome do passo: chave do resultado, do status e dos erros. */
  kind: string;
  /** "project" roda uma vez; "epic", uma vez por épico. */
  scope: "project" | "epic";
  /**
   * O que entra no contexto, na ordem: `prompt`, o `kind` de passos anteriores e, nos passos por épico,
   * também `name`, `description` e `features` do épico.
   */
  uses: string[];
  /** O mesmo, para `contextMode: "previous"`. Padrão: só o último de `uses`. */
  usesPrevious?: string[];
}

/** Um passo executável do pipeline. Sem `epicId`, é do projeto: se falhar, o pipeline para. */
export interface Step extends ArtifactSpec {
  kind: ArtifactKind;
  epicId?: string;
  statuses: Partial<Record<ArtifactKind, AIStatus>>;
  context: (mode: ContextMode) => string;
  save: (value: unknown) => void;
}

export const stepKey = ({ kind, epicId }: Step) => (epicId ? `${kind}:${epicId}` : kind);

function contextPart(value: unknown): unknown {
  if (Array.isArray(value)) return value.join("\n");
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return value;
}

export function joinContext(parts: unknown[]): string {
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
