import * as z from "zod";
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

export const CURRENT_SCHEMA_VERSION = 3;
export const SUPPORTED_SCHEMA_VERSIONS = [1, 2, 3, 4] as const;

const AIStatus = z.enum(AI_STATUSES);

const DocumentKind = z.enum(DOCUMENT_KIND_VALUES);

const UserStory = z.strictObject({
  id: z.string().min(1),
  title: z.string(),
  description: z.string(),
  acceptanceCriteria: z.string().optional(),
  subtasks: z.array(z.string()).optional(),
});

const Epic = z.strictObject({
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  features: z.array(z.string()),
  bdd: z.string().optional(),
  status: z.strictObject({ userStories: AIStatus.optional(), bdd: AIStatus.optional() }),
  userStories: z.array(UserStory),
});

const Artifact = z.strictObject({
  kind: DocumentKind,
  content: z.string(),
  status: AIStatus,
});

/**
 * Formato de exportação v1. É `strict`: campos desconhecidos (ex.: uma chave de API
 * colada por engano) são rejeitados na importação em vez de ignorados em silêncio.
 */
export const ExportV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  project: z.strictObject({
    id: z.string().min(1),
    title: z.string(),
    prompt: z.string(),
    language: z.string(),
    createdAt: z.string(),
  }),
  generation: z.strictObject({
    provider: z.string().optional(),
    model: z.string().optional(),
    promptsVersion: z.string(),
  }),
  /** Status por artefato que ainda não tem conteúdo (ex.: PENDING/FAILURE). */
  status: z.record(z.string(), AIStatus),
  artifacts: z.array(Artifact),
  epics: z.array(Epic),
});

export type ExportV1 = z.infer<typeof ExportV1Schema>;

const artifact = <K extends string, C extends z.ZodType>(kind: K, content: C) =>
  z.strictObject({ kind: z.literal(kind), content, status: AIStatus });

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
    usage: z.strictObject({ inputTokens: z.number(), outputTokens: z.number() }).optional(),
  }),
  artifacts: z.array(ArtifactV2),
  epics: z.array(EpicV2),
});

export type ExportV2 = z.infer<typeof ExportV2Schema>;

const EpicV3 = EpicV2.extend({
  priorities: z.array(EpicPrioritySchema).optional(),
  userStories: z.array(
    UserStory.extend({
      priority: z.enum(STORY_PRIORITIES).optional(),
      progress: z.enum(STORY_PROGRESS).optional(),
    }),
  ),
});

/** Formato de exportação v3: v2 mais app de origem, apoio à decisão, prioridades e andamento. */
export const ExportV3Schema = ExportV2Schema.extend({
  schemaVersion: z.literal(3),
  source: ProjectSourceSchema.optional(),
  epics: z.array(EpicV3),
  support: DecisionSupportSchema.optional(),
});

export type ExportV3 = z.infer<typeof ExportV3Schema>;

/**
 * Valida com o schema e devolve o valor como veio: os `z.object` dos documentos descartariam em silêncio os
 * campos que o app acrescentou.
 */
const keepingAllFields = <T extends z.ZodType>(schema: T) =>
  z.unknown().superRefine((value, ctx) => {
    for (const issue of schema.safeParse(value).error?.issues ?? []) ctx.addIssue({ ...issue });
  }) as z.ZodType<z.infer<T>>;

const ArtifactV4 = z.discriminatedUnion("kind", [
  artifact("expandedPrompt", keepingAllFields(ExpandedPromptSchema)),
  artifact("requirementDocument", keepingAllFields(RequirementDocumentSchema)),
  artifact("projectPlan", keepingAllFields(ProjectPlanSchema)),
  artifact("projectScope", keepingAllFields(ProjectScopeSchema)),
  artifact("projectArchitecture", keepingAllFields(ProjectArchitectureSchema)),
]);

/** Resultados dos passos criados pelo app, pelo `kind`; o conteúdo é o JSON que o app quiser. */
const Extras = z.record(z.string(), z.strictObject({ status: AIStatus, content: z.unknown().optional() }));

/** Formato de exportação v4: v3 mais o que o app acrescenta, `extras` e campos a mais em documentos e BDD. */
export const ExportV4Schema = ExportV3Schema.extend({
  schemaVersion: z.literal(4),
  project: ExportV3Schema.shape.project.extend({ extras: Extras.optional() }),
  artifacts: z.array(ArtifactV4),
  epics: z.array(EpicV3.extend({ bdd: keepingAllFields(BddSchema).optional(), extras: Extras.optional() })),
});

export type ExportV4 = z.infer<typeof ExportV4Schema>;
