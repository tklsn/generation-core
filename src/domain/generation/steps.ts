import type { z } from "zod";
import { withoutComponentIds } from "../../json.js";
import type { OutputIssue } from "../errors.js";
import { type StepEvent, transition } from "./machine.js";
import { type Bdd, type EpicList, OUTPUTS, type StoryList } from "./schemas.js";
import {
  type AIStatus,
  DOCUMENT_KIND_VALUES,
  type DocumentKind,
  type Epic,
  type PipelineState,
  type PromptTemplate,
  type UserStory,
} from "./types.js";

/**
 * Como cada passo monta o contexto:
 * - "accumulated": o prompt + todos os artefatos anteriores.
 * - "previous": só o artefato imediatamente anterior.
 */
export type ContextMode = "accumulated" | "previous";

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
  uses: readonly string[];
  /** O mesmo, para `contextMode: "previous"`. Padrão: só o último de `uses`. */
  usesPrevious?: readonly string[];
}

const DOCUMENT_PROMPTS: Record<DocumentKind, keyof typeof OUTPUTS> = {
  expandedPrompt: "sofia:starter:expand-prompt",
  requirementDocument: "sofia:starter:requirement-document",
  projectPlan: "sofia:starter:project-plan",
  projectScope: "sofia:starter:project-scope",
  projectArchitecture: "sofia:starter:project-architecture",
};

type DefaultStep = Omit<StepDefinition, "promptRef" | "name" | "description" | "schema"> & {
  promptRef: keyof typeof OUTPUTS;
};

const defaultStep = (step: DefaultStep): StepDefinition => ({ ...step, ...OUTPUTS[step.promptRef] });

export const DEFAULT_STEPS: StepDefinition[] = [
  ...DOCUMENT_KIND_VALUES.map((kind, i) =>
    defaultStep({
      kind,
      scope: "project",
      promptRef: DOCUMENT_PROMPTS[kind],
      uses: ["prompt", ...DOCUMENT_KIND_VALUES.slice(0, i)],
      ...(kind === "expandedPrompt" ? { keyList: "features" } : {}),
    }),
  ),
  defaultStep({
    kind: "epics",
    scope: "project",
    promptRef: "sofia:starter:epic-map",
    uses: ["prompt", ...DOCUMENT_KIND_VALUES],
    usesPrevious: ["expandedPrompt"],
    keyList: "epics",
  }),
  // O BDD vem antes das histórias, que o usam como contexto.
  defaultStep({
    kind: "bdd",
    scope: "epic",
    promptRef: "sofia:starter:map-bdd",
    uses: ["description", "features"],
    usesPrevious: ["description"],
  }),
  defaultStep({
    kind: "userStories",
    scope: "epic",
    promptRef: "sofia:starter:user-stories",
    uses: ["description", "features", "bdd"],
    usesPrevious: ["description"],
  }),
];

export const inputsOf = ({ uses, usesPrevious }: StepDefinition, mode: ContextMode) =>
  mode === "accumulated" ? uses : (usesPrevious ?? uses.slice(-1));

/** Campos do épico que um passo por épico pode citar em `uses`. */
export const EPIC_FIELDS = ["name", "description", "features"] as const;

const isEpicField = (input: string): input is (typeof EPIC_FIELDS)[number] =>
  (EPIC_FIELDS as readonly string[]).includes(input);

const isDocumentKind = (kind: string): kind is DocumentKind =>
  (DOCUMENT_KIND_VALUES as readonly string[]).includes(kind);

export const DOCUMENT_STEPS = DEFAULT_STEPS.filter((step) => isDocumentKind(step.kind)).map((step) => ({
  kind: step.kind as DocumentKind,
  promptRef: step.promptRef,
  accumulated: inputsOf(step, "accumulated"),
  previous: inputsOf(step, "previous"),
}));

export const DOCUMENT_KINDS = DOCUMENT_STEPS.map((s) => s.kind);

export const documentSchema = (kind: DocumentKind): z.ZodType => OUTPUTS[DOCUMENT_PROMPTS[kind]].schema;

/** Um passo ligado a um projeto (e a um épico, nos passos por épico). */
export interface Step<D extends StepDefinition = StepDefinition> {
  definition: D;
  epicId?: string;
  status: () => AIStatus | undefined;
  send: (event: StepEvent) => void;
  context: (mode: ContextMode) => string;
  save: (value: unknown) => void;
  /** Volta o passo para PENDING e apaga o resultado. */
  clear: () => void;
}

export const stepKey = ({ definition, epicId }: Step) => (epicId ? `${definition.kind}:${epicId}` : definition.kind);

const asText = (value: unknown) => (typeof value === "object" && value !== null ? JSON.stringify(value) : value);

function contextPart(value: unknown): unknown {
  return Array.isArray(value) ? value.map(asText).join("\n") : asText(value);
}

export function joinContext(parts: unknown[]): string {
  return parts.map(contextPart).filter(Boolean).join("\n\n");
}

/** Onde um passo guarda o status e o resultado. */
interface Slot {
  status: () => AIStatus | undefined;
  setStatus: (status: AIStatus) => void;
  /** O resultado, como entra no contexto de outro passo. */
  content: () => unknown;
  save: (value: unknown) => void;
  erase: () => void;
}

type Statuses = Record<string, AIStatus | undefined>;

// O estado é lido a cada uso: em `onChange`, o app pode trocar `documents`, `status` ou os épicos por cópias.
const statusIn = (statuses: () => Statuses, kind: string) => ({
  status: () => statuses()[kind],
  setStatus: (status: AIStatus) => {
    statuses()[kind] = status;
  },
});

function forContext(kind: DocumentKind, document: unknown): unknown {
  if (kind !== "projectArchitecture" || typeof document !== "object" || document === null) return document;
  const { components } = document as Record<string, unknown>;
  return components === undefined ? document : { ...document, components: withoutComponentIds(components) };
}

function documentSlot(state: PipelineState, kind: DocumentKind): Slot {
  const documents = () => state.documents as Record<string, unknown>;
  return {
    ...statusIn(() => state.status, kind),
    content: () => forContext(kind, documents()[kind]),
    save: (value) => {
      documents()[kind] = value;
    },
    erase: () => delete documents()[kind],
  };
}

function describeEpic({ name, description, features, userStories, extras = {} }: Epic) {
  const stories = userStories.map((story) => ({ title: story.title, description: story.description }));
  const results = Object.entries(extras).map(([kind, { content }]) => [kind, content]);
  return { name, description, features, userStories: stories, ...Object.fromEntries(results) };
}

function epicsSlot(state: PipelineState): Slot {
  return {
    ...statusIn(() => state.status, "epics"),
    content: () => state.epics.map(describeEpic),
    save: (value) => {
      state.epics = (value as EpicList).epics.map<Epic>((e) => ({
        id: crypto.randomUUID(),
        ...e,
        userStories: [],
        status: {},
      }));
    },
    erase: () => {
      for (const key of Object.keys(state.errors)) {
        if (state.epics.some((epic) => key.endsWith(`:${epic.id}`))) delete state.errors[key];
      }
      state.epics = [];
    },
  };
}

function bddSlot(epic: () => Epic): Slot {
  return {
    ...statusIn(() => epic().status, "bdd"),
    content: () => epic().bdd,
    save: (value) => {
      epic().bdd = value as Bdd;
    },
    erase: () => delete epic().bdd,
  };
}

function readStories(value: StoryList): UserStory[] {
  return value.user_stories.map(({ subtasks, ...story }) => ({
    id: crypto.randomUUID(),
    ...story,
    ...(subtasks.length > 0 ? { subtasks } : {}),
  }));
}

function userStoriesSlot(epic: () => Epic): Slot {
  return {
    ...statusIn(() => epic().status, "userStories"),
    content: () => epic().userStories.map(({ id: _id, originalId: _originalId, ...story }) => story),
    save: (value) => {
      epic().userStories = readStories(value as StoryList);
    },
    erase: () => {
      epic().userStories = [];
    },
  };
}

/** Passos criados pelo app. */
function extraSlot(owner: () => PipelineState | Epic, kind: string): Slot {
  const entry = () => ((owner().extras ??= {})[kind] ??= { status: "PENDING" });
  return {
    status: () => owner().extras?.[kind]?.status,
    setStatus: (status) => {
      entry().status = status;
    },
    content: () => owner().extras?.[kind]?.content,
    save: (value) => {
      entry().content = value;
    },
    erase: () => delete owner().extras?.[kind]?.content,
  };
}

function projectSlot(state: PipelineState, kind: string): Slot {
  if (kind === "epics") return epicsSlot(state);
  return isDocumentKind(kind) ? documentSlot(state, kind) : extraSlot(() => state, kind);
}

function epicSlot(state: PipelineState, { id }: Epic, kind: string): Slot {
  const epic = () => state.epics.find((e) => e.id === id)!;
  if (kind === "bdd") return bddSlot(epic);
  return kind === "userStories" ? userStoriesSlot(epic) : extraSlot(epic, kind);
}

/** O valor de um item de `uses`: primeiro o que é do épico, depois o que é do projeto. */
function inputValue(state: PipelineState, definitions: readonly StepDefinition[], input: string, epic?: Epic) {
  if (epic) {
    if (isEpicField(input)) return epic[input];
    if (definitions.some((d) => d.scope === "epic" && d.kind === input)) return epicSlot(state, epic, input).content();
  }
  return input === "prompt" ? state.prompt : projectSlot(state, input).content();
}

/** Na ordem das definições. Os passos por épico só aparecem depois que os épicos existem, um para cada. */
export function listSteps<D extends StepDefinition>(state: PipelineState, definitions: readonly D[]): Step<D>[] {
  const bind = (definition: D, slot: Slot, epic?: Epic): Step<D> => {
    const send = (event: StepEvent) => slot.setStatus(transition(slot.status(), event));
    return {
      definition,
      epicId: epic?.id,
      status: slot.status,
      send,
      context: (mode) =>
        joinContext(inputsOf(definition, mode).map((input) => inputValue(state, definitions, input, epic))),
      save: slot.save,
      clear: () => {
        send("RESET");
        slot.erase();
      },
    };
  };
  return definitions.flatMap((definition) =>
    definition.scope === "epic"
      ? state.epics.map((epic) => bind(definition, epicSlot(state, epic, definition.kind), epic))
      : [bind(definition, projectSlot(state, definition.kind))],
  );
}
