import type { z } from "zod";
import { type OutputIssue, WorkflowError } from "../../domain/errors.js";
import { DEFAULT_STEPS, EPIC_FIELDS, type StepDefinition } from "../../domain/generation/steps.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { toolName } from "./generateArtifact.js";
import type { Profile } from "./generators/types.js";

export interface WorkflowStep extends StepDefinition {
  /** Modelo deste passo; vale mais que o do pipeline. */
  model?: string;
  /** Provedor deste passo; vale mais que o do pipeline. */
  provider?: Provider;
  /** Perfil de geração deste passo; vale mais que o do pipeline. */
  profile?: Profile;
}

/** Um passo novo. Sem `promptRef`, vale o `kind`; sem `name`, o `kind` no formato de nome de tool. */
export type NewStep<T = unknown> = Omit<WorkflowStep, "promptRef" | "name" | "description" | "schema" | "check"> & {
  promptRef?: string;
  name?: string;
  description?: string;
  schema: z.ZodType<T>;
  check?(value: T): OutputIssue[];
};

/** Onde entra um passo novo: depois ou antes de outro. Sem nenhum dos dois, na posição padrão do escopo. */
export interface StepPosition {
  after?: string;
  before?: string;
}

const KIND_PATTERN = /^[A-Za-z][\w-]*$/;

// Nomes que `uses` já entende como outra coisa.
const RESERVED_KINDS: readonly string[] = ["prompt", ...EPIC_FIELDS];

/** Passos cujo resultado o pacote lê por campos fixos: o schema deles não pode mudar. */
const FIXED_SCHEMAS = ["epics", "userStories"];

const builtIns = new Map(DEFAULT_STEPS.map((step) => [step.kind, step]));

/** Formato que os outros passos e os apps leem, nos passos do pacote. */
export const originalSchema = (kind: string): z.ZodType | undefined => builtIns.get(kind)?.schema;

const REQUIRED = ["promptRef", "name", "schema", "uses"] as const;

const fieldsOf = (schema: z.ZodType) => Object.keys((schema as Partial<z.ZodObject>).shape ?? {});

function checkKind(kind: string, earlier: Set<string>) {
  if (!KIND_PATTERN.test(kind)) {
    throw new WorkflowError(`O nome de passo "${kind}" é inválido: comece com letra e use só letras, números, _ e -.`);
  }
  if (RESERVED_KINDS.includes(kind) || kind in Object.prototype) {
    throw new WorkflowError(`O nome de passo "${kind}" é reservado: escolha outro \`kind\`.`);
  }
  if (earlier.has(kind)) {
    throw new WorkflowError(`O passo "${kind}" já existe: use \`change\` para trocá-lo ou outro \`kind\`.`);
  }
}

/** Um passo com o nome de um do pacote grava no mesmo campo do projeto, então precisa do mesmo formato. */
function checkBuiltIn({ kind, scope, schema }: WorkflowStep) {
  const original = builtIns.get(kind);
  if (!original) return;
  if (scope !== original.scope) {
    throw new WorkflowError(`O passo "${kind}" precisa ter \`scope: "${original.scope}"\`: use outro \`kind\`.`);
  }
  if (schema === original.schema) return;
  if (FIXED_SCHEMAS.includes(kind)) {
    throw new WorkflowError(
      `O \`schema\` do passo "${kind}" não pode mudar: para dados novos, adicione um passo com outro \`kind\`.`,
    );
  }
  const fields = fieldsOf(schema);
  const missing = fieldsOf(original.schema).filter((field) => !fields.includes(field));
  if (missing.length > 0) {
    throw new WorkflowError(
      `O \`schema\` do passo "${kind}" precisa manter os campos ${missing.join(", ")}: use \`.extend()\` no original.`,
    );
  }
}

function checkRequired(step: WorkflowStep) {
  const missing = REQUIRED.find((field) => step[field] === undefined);
  if (missing) throw new WorkflowError(`O passo "${step.kind}" está sem \`${missing}\`.`);
  if (!("shape" in step.schema)) {
    throw new WorkflowError(`O \`schema\` do passo "${step.kind}" precisa ser um \`z.object\`.`);
  }
}

function checkInputs(step: WorkflowStep, steps: readonly WorkflowStep[], earlier: Set<string>) {
  const { kind, scope, uses, usesPrevious = [] } = step;
  if (uses.length === 0) {
    throw new WorkflowError(`O passo "${kind}" está sem \`uses\`: informe o que entra no contexto dele.`);
  }
  const epicFields: readonly string[] = scope === "epic" ? EPIC_FIELDS : [];
  for (const input of [...uses, ...usesPrevious]) {
    if (input === "prompt" || epicFields.includes(input)) continue;
    const source = steps.find((s) => s.kind === input);
    if (!source) {
      throw new WorkflowError(`O passo "${kind}" cita "${input}", que não existe: tire do \`uses\` ou adicione antes.`);
    }
    if (scope === "project" && source.scope === "epic") {
      throw new WorkflowError(
        `O passo de projeto "${kind}" cita o passo por épico "${input}": use "epics" no lugar dele.`,
      );
    }
    if (!earlier.has(input)) {
      throw new WorkflowError(`O passo "${kind}" cita "${input}", que não roda antes dele: mude a ordem dos passos.`);
    }
  }
}

/** Ordem das três fases: passos de projeto (com `epics`), passos por épico, passos de projeto. */
function checkPhases(steps: readonly WorkflowStep[]) {
  const first = steps.findIndex((s) => s.scope === "epic");
  if (first < 0) return;
  const epics = steps.findIndex((s) => s.kind === "epics");
  if (epics < 0 || epics > first) {
    throw new WorkflowError(
      `O passo por épico "${steps[first]!.kind}" precisa do passo "epics" antes dele: ` +
        `mantenha "epics" ou remova os passos por épico primeiro.`,
    );
  }
  const last = steps.map((s) => s.scope).lastIndexOf("epic");
  const between = steps.slice(first, last).find((s) => s.scope === "project");
  if (between) {
    throw new WorkflowError(
      `O passo de projeto "${between.kind}" está entre passos por épico: coloque antes ou depois de todos eles.`,
    );
  }
}

function checkKinds(steps: readonly WorkflowStep[]) {
  const seen = new Set<string>();
  for (const { kind } of steps) {
    checkKind(kind, seen);
    seen.add(kind);
  }
}

function checkSteps(steps: readonly WorkflowStep[]) {
  checkKinds(steps);
  checkPhases(steps);
  const earlier = new Set<string>();
  for (const step of steps) {
    checkRequired(step);
    checkBuiltIn(step);
    checkInputs(step, steps, earlier);
    earlier.add(step.kind);
  }
}

function withoutInput({ usesPrevious, ...step }: WorkflowStep, kind: string): WorkflowStep {
  const keep = (input: string) => input !== kind;
  const previous = usesPrevious?.filter(keep);
  return { ...step, uses: step.uses.filter(keep), ...(previous?.length ? { usesPrevious: previous } : {}) };
}

/** Cópia congelada: quem recebe o passo não consegue mudar o workflow de onde ele veio. */
function frozen(step: WorkflowStep): WorkflowStep {
  const { uses, usesPrevious } = step;
  return Object.freeze({
    ...step,
    uses: Object.freeze([...uses]),
    ...(usesPrevious && { usesPrevious: Object.freeze([...usesPrevious]) }),
  });
}

/** Os passos do pipeline, na ordem de execução. É imutável: `add`, `change` e `remove` devolvem outro. */
export class Workflow {
  readonly steps: readonly WorkflowStep[];

  constructor(steps: readonly WorkflowStep[]) {
    checkSteps(steps);
    this.steps = Object.freeze(steps.map(frozen));
  }

  add<T>(step: NewStep<T>, position: StepPosition = {}): Workflow {
    const added: WorkflowStep = {
      ...step,
      promptRef: step.promptRef ?? step.kind,
      name: step.name ?? toolName(step.kind),
      description: step.description ?? "",
    };
    const steps = [...this.steps];
    steps.splice(this.insertionIndex(added, position), 0, added);
    return new Workflow(steps);
  }

  change(kind: string, patch: Partial<WorkflowStep> | ((step: WorkflowStep) => Partial<WorkflowStep>)): Workflow {
    const current = this.steps[this.indexOf(kind)]!;
    const changes = typeof patch === "function" ? patch(current) : patch;
    const changed = { ...current, ...changes };
    if (changed.kind !== current.kind || changed.scope !== current.scope) {
      throw new WorkflowError(
        `\`change\` não muda \`kind\` nem \`scope\` do passo "${kind}": use \`remove\` e \`add\`.`,
      );
    }
    return new Workflow(this.steps.map((step) => (step === current ? changed : step)));
  }

  remove(kind: string): Workflow {
    this.indexOf(kind);
    const others = this.steps.filter((step) => step.kind !== kind);
    return new Workflow(others.map((step) => withoutInput(step, kind)));
  }

  private indexOf(kind: string): number {
    const index = this.steps.findIndex((step) => step.kind === kind);
    if (index < 0) throw new WorkflowError(`Não há o passo "${kind}": confira o nome em \`workflow.steps\`.`);
    return index;
  }

  private insertionIndex(
    { kind, scope, uses, usesPrevious = [] }: WorkflowStep,
    { after, before }: StepPosition,
  ): number {
    if (after !== undefined && before !== undefined) {
      throw new WorkflowError(`Informe só \`after\` ou só \`before\` para o passo "${kind}".`);
    }
    if (after !== undefined) return this.indexOf(after) + 1;
    if (before !== undefined) return this.indexOf(before);

    const epics = this.steps.findIndex((step) => step.kind === "epics");
    if (scope === "epic") {
      const lastOfEpic = this.steps.map((step) => step.scope).lastIndexOf("epic");
      const anchor = lastOfEpic >= 0 ? lastOfEpic : epics;
      return anchor >= 0 ? anchor + 1 : this.steps.length;
    }
    const inputs = [...uses, ...usesPrevious];
    const needsEpics = this.steps.slice(epics).some((step) => inputs.includes(step.kind));
    return needsEpics || epics < 0 ? this.steps.length : epics;
  }
}

export const defaultWorkflow = new Workflow(DEFAULT_STEPS);
