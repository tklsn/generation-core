import { z } from "zod";

/** Versão atual do formato de exportação. */
export const CURRENT_SCHEMA_VERSION = 1;
export const SUPPORTED_SCHEMA_VERSIONS = [1] as const;

const AIStatus = z.enum(["PENDING", "SKIPPED", "DOING", "SUCCESS", "FAILURE"]);

const DocumentKind = z.enum([
  "expandedPrompt",
  "requirementDocument",
  "projectPlan",
  "projectScope",
  "projectArchitecture",
]);

const UserStory = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    description: z.string(),
    acceptanceCriteria: z.string().optional(),
    subtasks: z.array(z.string()).optional(),
  })
  .strict();

const Epic = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    description: z.string(),
    features: z.array(z.string()),
    /** JSON do BDD como veio do modelo; os cenários vivem dentro dele. */
    bdd: z.string().optional(),
    status: z.object({ userStories: AIStatus.optional(), bdd: AIStatus.optional() }).strict(),
    userStories: z.array(UserStory),
  })
  .strict();

const Artifact = z
  .object({
    kind: DocumentKind,
    /** JSON devolvido pelo modelo (string), como o D.E.C.K guarda. */
    content: z.string(),
    status: AIStatus,
  })
  .strict();

/**
 * Formato de exportação v1. É `strict`: campos desconhecidos (ex.: uma chave de API
 * colada por engano) são rejeitados na importação em vez de ignorados em silêncio.
 */
export const ExportV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    exportedAt: z.string(),
    project: z
      .object({
        id: z.string().min(1),
        title: z.string(),
        prompt: z.string(),
        language: z.string(),
        createdAt: z.string(),
      })
      .strict(),
    generation: z
      .object({
        provider: z.string().optional(),
        model: z.string().optional(),
        promptsVersion: z.string(),
      })
      .strict(),
    /** Status por artefato que ainda não tem conteúdo (ex.: PENDING/FAILURE). */
    status: z.record(z.string(), AIStatus),
    artifacts: z.array(Artifact),
    epics: z.array(Epic),
  })
  .strict();

export type ExportV1 = z.infer<typeof ExportV1Schema>;
