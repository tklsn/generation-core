import type { DecisionSupport, EpicPriority, ProjectSource } from "../support.js";
import type {
  Bdd,
  ExpandedPrompt,
  ProjectArchitecture,
  ProjectPlan,
  ProjectScope,
  RequirementDocument,
} from "./schemas.js";

export interface FunctionDefinition {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export const AI_STATUSES = ["PENDING", "SKIPPED", "DOING", "SUCCESS", "FAILURE"] as const;
export type AIStatus = (typeof AI_STATUSES)[number];

/** Texto de um prompt: `%{nome}%` é trocado pelos parâmetros; `loop`, se houver, vem depois do `header`. */
export interface PromptTemplate {
  header: string;
  loop?: string[];
}

export interface PromptEntry {
  parameters: Record<string, { type: string }>;
  prompts: PromptTemplate;
}

/** Idioma dos próprios prompts. D6: os do pacote só existem em pt-BR. */
export type PromptLocale = "pt-BR" | "en-US" | (string & {});

export const DOCUMENT_KIND_VALUES = [
  "expandedPrompt",
  "requirementDocument",
  "projectPlan",
  "projectScope",
  "projectArchitecture",
] as const;
export type DocumentKind = (typeof DOCUMENT_KIND_VALUES)[number];

export interface Documents {
  expandedPrompt?: ExpandedPrompt;
  requirementDocument?: RequirementDocument;
  projectPlan?: ProjectPlan;
  projectScope?: ProjectScope;
  projectArchitecture?: ProjectArchitecture;
}

export type ArtifactKind = DocumentKind | "epics" | "userStories" | "bdd";

export const STORY_PRIORITIES = ["must", "should", "could", "wont"] as const;
export type StoryPriority = (typeof STORY_PRIORITIES)[number];
export const STORY_PROGRESS = ["PENDING", "DOING", "DONE"] as const;
export type StoryProgress = (typeof STORY_PROGRESS)[number];

export interface UserStory {
  id: string;
  /** Id que a história tinha no arquivo importado (só quando a importação gerou ids novos). */
  originalId?: string;
  title: string;
  description: string;
  acceptanceCriteria?: string;
  subtasks?: string[];
  priority?: StoryPriority;
  /** Andamento da história no aplicativo (não é o status da geração). */
  progress?: StoryProgress;
}

/** Resultado de um passo criado pelo app. Sem `content`, o passo ainda não terminou. */
export interface ExtraArtifact {
  status: AIStatus;
  content?: unknown;
}

export interface Epic {
  id: string;
  originalId?: string;
  name: string;
  description: string;
  features: string[];
  bdd?: Bdd;
  userStories: UserStory[];
  status: { userStories?: AIStatus; bdd?: AIStatus };
  priorities?: EpicPriority[];
  /** Passos por épico criados pelo app, pelo `kind`. */
  extras?: Record<string, ExtraArtifact>;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Estado do projeto. É um objeto simples: o pacote o altera no lugar e avisa por
 * `onChange`; quem usa o pacote persiste onde quiser (IndexedDB, banco etc.).
 */
export interface PipelineState {
  id: string;
  originalId?: string;
  title: string;
  prompt: string;
  /** Idioma de saída (ex.: "pt-BR", "en", "en-US"). */
  language: string;
  createdAt: string;
  provider?: string;
  model?: string;
  /** Total de tokens gastos no projeto, com retentativas. Ausente se o provedor não informar. */
  usage?: Usage;
  documents: Documents;
  epics: Epic[];
  /** Passos do projeto criados pelo app, pelo `kind`. */
  extras?: Record<string, ExtraArtifact>;
  /** Decisões, premissas e riscos. O pipeline não os lê; só acompanham o projeto (ver `extraContext`). */
  support?: DecisionSupport;
  source?: ProjectSource;
  status: Partial<Record<DocumentKind | "epics", AIStatus>>;
  /** Última mensagem de erro por artefato (`bdd:<epicId>` para os de épico). */
  errors: Record<string, string>;
}
