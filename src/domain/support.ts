// Apoio à decisão e origem do projeto: o que os apps da família trocam além do que o pipeline gera.
// Tudo `strict`: campo desconhecido é erro, não perda silenciosa.
import { z } from "zod";

export const PROJECT_APPS = ["deck", "sofia", "castor", "foz"] as const;
export type ProjectApp = (typeof PROJECT_APPS)[number];

/** Quem gerou o arquivo e o id do projeto lá. */
export const ProjectSourceSchema = z.object({ app: z.enum(PROJECT_APPS), projectId: z.string().min(1) }).strict();
export type ProjectSource = z.infer<typeof ProjectSourceSchema>;

/** Quem escreveu o item e o trecho do documento de onde ele saiu. */
const provenance = {
  origin: z.enum(["USER", "AI"]),
  artifact: z.string().optional(),
  quote: z.string().optional(),
};
const level = z.number().int().min(1).max(3);
const id = z.string().min(1);

const Option = z
  .object({
    id,
    label: z.string().min(1),
    origin: z.enum(["USER", "AI"]),
    /** Está na matriz de decisão. */
    inMatrix: z.boolean(),
    details: z
      .object({
        summary: z.string().nullish(),
        pros: z.array(z.string()),
        cons: z.array(z.string()),
        assumptions: z.array(z.string()),
        risks: z.array(z.object({ text: z.string(), probability: level, impact: level }).strict()).optional(),
        source: z.object({ artifact: z.string(), section: z.string().nullable() }).strict().nullish(),
      })
      .strict()
      .optional(),
  })
  .strict();

const Criterion = z.object({ id, label: z.string(), weight: z.number().min(0).max(100) }).strict();

const Score = z
  .object({
    optionId: id,
    criterionId: id,
    value: z.number().min(0).max(10),
    low: z.number().optional(),
    high: z.number().optional(),
    suggestedValue: z.number().optional(),
    rationale: z.string().optional(),
    artifact: z.string().optional(),
    quote: z.string().optional(),
    confirmed: z.boolean(),
  })
  .strict();

/** A matriz como estava no momento da decisão. */
const RankingSnapshot = z
  .object({
    at: z.string(),
    criteria: z.array(Criterion),
    options: z.array(z.object({ id, label: z.string() }).strict()),
    scores: z.array(z.object({ optionId: id, criterionId: id, value: z.number(), confirmed: z.boolean() }).strict()),
    ranking: z.array(z.object({ optionId: id, total: z.number(), position: z.number() }).strict()),
  })
  .strict();

const Decision = z
  .object({
    id,
    question: z.string().min(1),
    state: z.enum(["OPEN", "DECIDED"]),
    chosenOptionId: id.optional(),
    justification: z.string(),
    decidedAt: z.iso.datetime().optional(),
    reviewAt: z.iso.datetime().optional(),
    /** Uma premissa ligada caiu e a decisão ainda não foi revista. */
    needsReviewSince: z.iso.datetime().optional(),
    artifact: z.string().optional(),
    options: z.array(Option),
    criteria: z.array(Criterion),
    scores: z.array(Score),
    rankingSnapshot: RankingSnapshot.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const options = new Set(d.options.map((o) => o.id));
    const criteria = new Set(d.criteria.map((c) => c.id));
    if (d.chosenOptionId ? !options.has(d.chosenOptionId) : d.state === "DECIDED")
      ctx.addIssue({ code: "custom", path: ["chosenOptionId"], message: "A escolha não está entre as opções" });
    if (d.scores.some((s) => !options.has(s.optionId) || !criteria.has(s.criterionId)))
      ctx.addIssue({ code: "custom", path: ["scores"], message: "Nota de uma opção ou critério que não existe" });
  });

const Assumption = z
  .object({
    id,
    text: z.string().min(1),
    state: z.enum(["SUGGESTED", "OPEN", "VALIDATED", "INVALIDATED"]),
    /** Por que está neste estado. */
    reason: z.string().optional(),
    ...provenance,
    /** Decisões e documentos que dependem dela. */
    links: z.array(
      z
        .object({
          decisionId: id.optional(),
          artifact: z.string().optional(),
          quote: z.string().optional(),
          /** A premissa caiu e o documento ainda não foi refeito. */
          stale: z.boolean().optional(),
        })
        .strict(),
    ),
  })
  .strict();

const Risk = z
  .object({
    id,
    text: z.string().min(1),
    /** 1 (baixa) a 3 (alta). */
    probability: level,
    impact: level,
    state: z.enum(["SUGGESTED", "CONFIRMED"]),
    ...provenance,
    response: z.enum(["avoid", "mitigate", "transfer", "accept"]).optional(),
    plan: z.string().optional(),
  })
  .strict();

export const DecisionSupportSchema = z
  .object({ decisions: z.array(Decision), assumptions: z.array(Assumption), risks: z.array(Risk) })
  .strict()
  .superRefine((s, ctx) => {
    const decisions = new Set(s.decisions.map((d) => d.id));
    for (const [i, a] of s.assumptions.entries())
      if (a.links.some((l) => l.decisionId && !decisions.has(l.decisionId)))
        ctx.addIssue({
          code: "custom",
          path: ["assumptions", i, "links"],
          message: "Liga a uma decisão que não existe",
        });
  });
export type DecisionSupport = z.infer<typeof DecisionSupportSchema>;

const priorityFields = z.record(z.string(), z.union([z.number(), z.string()]));
/** Priorização de um épico num método; `suggested` é o que a IA preencheu. */
export const EpicPrioritySchema = z
  .object({
    method: z.enum(["RICE", "MOSCOW", "WSJF"]),
    fields: priorityFields,
    suggested: priorityFields.optional(),
    confirmedAt: z.iso.datetime().optional(),
  })
  .strict();
export type EpicPriority = z.infer<typeof EpicPrioritySchema>;
