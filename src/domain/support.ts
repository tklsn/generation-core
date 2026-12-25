// Apoio à decisão e origem do projeto: o que os apps da família trocam além do que o pipeline gera.
// Tudo `strict`: campo desconhecido é erro, não perda silenciosa.
import * as z from "zod";

export const PROJECT_APPS = ["deck", "sofia", "castor", "foz"] as const;
export type ProjectApp = (typeof PROJECT_APPS)[number];

export const ProjectSourceSchema = z.strictObject({ app: z.enum(PROJECT_APPS), projectId: z.string().min(1) });
export type ProjectSource = z.infer<typeof ProjectSourceSchema>;

const origin = z.enum(["USER", "AI"]);
const provenance = {
  origin,
  artifact: z.string().optional(),
  quote: z.string().optional(),
};
const level = z.number().int().min(1).max(3);
const id = z.string().min(1);

const Option = z.strictObject({
  id,
  label: z.string().min(1),
  origin,
  inMatrix: z.boolean(),
  details: z
    .strictObject({
      summary: z.string().nullish(),
      pros: z.array(z.string()),
      cons: z.array(z.string()),
      assumptions: z.array(z.string()),
      risks: z.array(z.strictObject({ text: z.string(), probability: level, impact: level })).optional(),
      source: z.strictObject({ artifact: z.string(), section: z.string().nullable() }).nullish(),
    })
    .optional(),
});

const Criterion = z.strictObject({ id, label: z.string(), weight: z.number().min(0).max(100) });

const Score = z.strictObject({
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
});

const RankingSnapshot = z.strictObject({
  at: z.string(),
  criteria: z.array(Criterion),
  options: z.array(z.strictObject({ id, label: z.string() })),
  scores: z.array(z.strictObject({ optionId: id, criterionId: id, value: z.number(), confirmed: z.boolean() })),
  ranking: z.array(z.strictObject({ optionId: id, total: z.number(), position: z.number() })),
});

const Decision = z
  .strictObject({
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
  .superRefine((d, ctx) => {
    const options = new Set(d.options.map((o) => o.id));
    const criteria = new Set(d.criteria.map((c) => c.id));
    const validChoice = d.chosenOptionId ? options.has(d.chosenOptionId) : d.state === "OPEN";
    if (!validChoice)
      ctx.addIssue({ code: "custom", path: ["chosenOptionId"], message: "A escolha não está entre as opções" });
    if (d.scores.some((s) => !options.has(s.optionId) || !criteria.has(s.criterionId)))
      ctx.addIssue({ code: "custom", path: ["scores"], message: "Nota de uma opção ou critério que não existe" });
  });

const Assumption = z.strictObject({
  id,
  text: z.string().min(1),
  state: z.enum(["SUGGESTED", "OPEN", "VALIDATED", "INVALIDATED"]),
  reason: z.string().optional(),
  ...provenance,
  links: z.array(
    z.strictObject({
      decisionId: id.optional(),
      artifact: z.string().optional(),
      quote: z.string().optional(),
      /** A premissa caiu e o documento ainda não foi refeito. */
      stale: z.boolean().optional(),
    }),
  ),
});

const Risk = z.strictObject({
  id,
  text: z.string().min(1),
  /** 1 (baixa) a 3 (alta). */
  probability: level,
  impact: level,
  state: z.enum(["SUGGESTED", "CONFIRMED"]),
  ...provenance,
  response: z.enum(["avoid", "mitigate", "transfer", "accept"]).optional(),
  plan: z.string().optional(),
});

export const DecisionSupportSchema = z
  .strictObject({ decisions: z.array(Decision), assumptions: z.array(Assumption), risks: z.array(Risk) })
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
export const EpicPrioritySchema = z.strictObject({
  method: z.enum(["RICE", "MOSCOW", "WSJF"]),
  fields: priorityFields,
  suggested: priorityFields.optional(),
  confirmedAt: z.iso.datetime().optional(),
});
export type EpicPriority = z.infer<typeof EpicPrioritySchema>;
