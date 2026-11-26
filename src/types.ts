export interface FunctionDefinition {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type AIStatus = "PENDING" | "SKIPPED" | "DOING" | "SUCCESS" | "FAILURE";

export interface PromptEntry {
  parameters: Record<string, { type: string }>;
  prompts: { header: string; loop?: string[] };
}

/** Idioma dos próprios prompts. D6: só pt-BR existe na versão v1. */
export type PromptLocale = "pt-BR" | "en-US";

/** Os cinco documentos, na ordem de geração. */
export type DocumentKind =
  | "expandedPrompt"
  | "requirementDocument"
  | "projectPlan"
  | "projectScope"
  | "projectArchitecture";

/** Tudo o que o pipeline gera. `userStories` e `bdd` são por épico. */
export type ArtifactKind = DocumentKind | "epics" | "userStories" | "bdd";

export interface UserStory {
  id: string;
  /** Id que a história tinha no arquivo importado (só quando a importação gerou ids novos). */
  originalId?: string;
  title: string;
  description: string;
  acceptanceCriteria?: string;
  subtasks?: string[];
}

export interface Epic {
  id: string;
  originalId?: string;
  name: string;
  description: string;
  features: string[];
  /** JSON do BDD devolvido pelo modelo (string, como no D.E.C.K). */
  bdd?: string;
  userStories: UserStory[];
  status: { userStories?: AIStatus; bdd?: AIStatus };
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
  documents: Partial<Record<DocumentKind, string>>;
  epics: Epic[];
  status: Partial<Record<DocumentKind | "epics", AIStatus>>;
  /** Última mensagem de erro por artefato (`bdd:<epicId>` para os de épico). */
  errors: Record<string, string>;
}
