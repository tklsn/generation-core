import { z } from "zod";
import { AI_STATUSES, DOCUMENT_KIND_VALUES, STORY_PRIORITIES, STORY_PROGRESS } from "../domain/generation/types.js";
import {
  BddSchema,
  ExpandedPromptSchema,
  ProjectArchitectureSchema,
  ProjectPlanSchema,
  ProjectScopeSchema,
  RequirementDocumentSchema,
} from "../domain/generation/schemas.js";
import { DecisionSupportSchema, EpicPrioritySchema, ProjectSourceSchema } from "../domain/support.js";

/** Versão atual do formato de exportação. */
export const CURRENT_SCHEMA_VERSION = 3;
export const SUPPORTED_SCHEMA_VERSIONS = [1, 2, 3] as const;

const AIStatus = z.enum(AI_STATUSES);

const DocumentKind = z.enum(DOCUMENT_KIND_VALUES);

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

// ── v2: o conteúdo dos documentos e o BDD são objetos tipados (v1 guardava a string JSON do modelo) ──

const artifact = <K extends string, C extends z.ZodType>(kind: K, content: C) =>
  z.object({ kind: z.literal(kind), content, status: AIStatus }).strict();

const ArtifactV2 = z.discriminatedUnion("kind", [
  artifact("expandedPrompt", ExpandedPromptSchema),
  artifact("requirementDocument", RequirementDocumentSchema),
  artifact("projectPlan", ProjectPlanSchema),
  artifact("projectScope", ProjectScopeSchema),
  artifact("projectArchitecture", ProjectArchitectureSchema),
]);

const EpicV2 = Epic.extend({ bdd: BddSchema.optional() });

/** Formato de exportação v2 (só leitura). Igual ao v1, com `content` e `bdd` como objetos tipados. */
export const ExportV2Schema = ExportV1Schema.extend({
  schemaVersion: z.literal(2),
  generation: ExportV1Schema.shape.generation.extend({
    usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }).strict().optional(),
  }),
  artifacts: z.array(ArtifactV2),
  epics: z.array(EpicV2),
}).strict();

export type ExportV2 = z.infer<typeof ExportV2Schema>;

// ── v3: o que os apps da família (D.E.C.K, SofIA, Castor e Foz) trocam além do que o pipeline gera ──

const EpicV3 = EpicV2.extend({
  priorities: z.array(EpicPrioritySchema).optional(),
  userStories: z.array(
    UserStory.extend({
      priority: z.enum(STORY_PRIORITIES).optional(),
      progress: z.enum(STORY_PROGRESS).optional(),
    }),
  ),
});

/** Formato de exportação v3 (atual): v2 mais app de origem, apoio à decisão, prioridades e andamento. */
export const ExportV3Schema = ExportV2Schema.extend({
  schemaVersion: z.literal(3),
  source: ProjectSourceSchema.optional(),
  epics: z.array(EpicV3),
  support: DecisionSupportSchema.optional(),
}).strict();

export type ExportV3 = z.infer<typeof ExportV3Schema>;
