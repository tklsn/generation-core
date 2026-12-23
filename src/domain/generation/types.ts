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

export interface PromptEntry {
  parameters: Record<string, { type: string }>;
  prompts: { header: string; loop?: string[] };
}

/** Idioma dos próprios prompts. D6: só pt-BR existe na versão v1. */
export type PromptLocale = "pt-BR" | "en-US";

/** Os cinco documentos, na ordem de geração. */
export const DOCUMENT_KIND_VALUES = [
  "expandedPrompt",
  "requirementDocument",
  "projectPlan",
  "projectScope",
  "projectArchitecture",
] as const;
export type DocumentKind = (typeof DOCUMENT_KIND_VALUES)[number];

/** O objeto tipado de cada documento (validado por zod; ver `schemas.ts`). */
export interface Documents {
  expandedPrompt?: ExpandedPrompt;
  requirementDocument?: RequirementDocument;
  projectPlan?: ProjectPlan;
  projectScope?: ProjectScope;
  projectArchitecture?: ProjectArchitecture;
}

/** Tudo o que o pipeline gera. `userStories` e `bdd` são por épico. */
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
  /** MoSCoW. */
  priority?: StoryPriority;
  /** Andamento da história no aplicativo (não é o status da geração). */
  progress?: StoryProgress;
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
}

/** Tokens cobrados pelo provedor. */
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
  /** Decisões, premissas e riscos. O pipeline não os lê; só acompanham o projeto (ver `extraContext`). */
  support?: DecisionSupport;
  /** De onde o projeto foi importado. */
  source?: ProjectSource;
  status: Partial<Record<DocumentKind | "epics", AIStatus>>;
  /** Última mensagem de erro por artefato (`bdd:<epicId>` para os de épico). */
  errors: Record<string, string>;
}
