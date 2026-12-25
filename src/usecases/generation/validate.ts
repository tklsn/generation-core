import * as z from "zod";
import { IncompleteResponseError, type OutputIssue } from "../../domain/errors.js";
import { dropCopies, findJunk } from "../../junk.js";
import { invalidResponse, issuesOf } from "../../ports/generation/structured.js";

const MAX_REPAIR_ROUNDS = 3;

type Path = (string | number)[];

type Validation<T> = { ok: true; value: T } | { ok: false; issues: OutputIssue[] };

function validate<T>(schema: z.ZodType<T>, value: unknown): Validation<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
  const junk = findJunk(parsed.data);
  return junk.length > 0 ? { ok: false, issues: junk } : { ok: true, value: parsed.data };
}

/** Menor trecho que dá para refazer sozinho: o item da lista (`features[0]`) ou o campo de topo (`overview`). */
function unitOf(path: Path): Path {
  const at = path.findIndex((p, i) => i > 0 && typeof p === "number");
  return at >= 0 ? path.slice(0, at + 1) : path.slice(0, 1);
}

function schemaAt(schema: z.ZodType, path: Path): z.ZodType | undefined {
  let current: z.ZodType | undefined = schema;
  for (const key of path) {
    while (current instanceof z.ZodOptional || current instanceof z.ZodNullable)
      current = current.unwrap() as z.ZodType;
    if (current instanceof z.ZodObject && typeof key === "string")
      current = (current.shape as Record<string, z.ZodType>)[key];
    else if (current instanceof z.ZodArray && typeof key === "number") current = current.element as z.ZodType;
    else return undefined;
  }
  return current;
}

const read = (root: unknown, path: Path) => path.reduce<any>((v, k) => v?.[k], root);

function write(root: unknown, path: Path, value: unknown) {
  read(root, path.slice(0, -1))[path.at(-1)!] = value;
}

type Redo = (sub: z.ZodType, path: Path, current: unknown, issues: OutputIssue[]) => Promise<unknown>;

interface BrokenUnit {
  path: Path;
  issues: OutputIssue[];
}

/** Agrupa os problemas por trecho, do último para o primeiro: refazer ou descartar um item não desloca os que faltam. */
function brokenUnits(issues: OutputIssue[]): BrokenUnit[] {
  const units = new Map<string, BrokenUnit>();
  for (const issue of issues) {
    const path = unitOf(issue.path);
    const key = JSON.stringify(path);
    const unit = units.get(key) ?? { path, issues: [] };
    unit.issues.push(issue);
    units.set(key, unit);
  }
  return [...units.values()].sort((a, b) => (b.path.at(-1)! > a.path.at(-1)! ? 1 : -1));
}

class Repair<T> {
  constructor(
    private readonly schema: z.ZodType<T>,
    private value: unknown,
    private readonly redo: Redo,
  ) {}

  async run(): Promise<T> {
    for (let round = 1; ; round++) {
      this.value = dropCopies(this.value);
      const result = validate(this.schema, this.value);
      if (result.ok) return result.value;
      const { issues } = result;
      if (round > MAX_REPAIR_ROUNDS) throw this.failure(issues);

      const units = brokenUnits(issues);
      // Problema na raiz: não há trecho menor para refazer.
      if (units.some((unit) => unit.path.length === 0)) throw this.failure(issues);

      for (const unit of units) {
        const unitSchema = schemaAt(this.schema, unit.path);
        if (!unitSchema) throw this.failure(issues);
        await this.redoUnit(unit, unitSchema);
      }
      if (round === MAX_REPAIR_ROUNDS) this.dropBrokenItems(units);
    }
  }

  private async redoUnit({ path, issues }: BrokenUnit, schema: z.ZodType) {
    try {
      const answer = await this.redo(schema, path, read(this.value, path), issues);
      const redone = validate(schema, dropCopies(answer));
      if (redone.ok) write(this.value, path, redone.value);
    } catch (error) {
      // Resposta ruim também no reparo: o trecho fica para a próxima rodada.
      if (!(error instanceof IncompleteResponseError)) throw error;
    }
  }

  private dropBrokenItems(units: BrokenUnit[]) {
    for (const { path } of units) {
      const parent = read(this.value, path.slice(0, -1));
      const isListItem = typeof path.at(-1) === "number" && Array.isArray(parent);
      if (!isListItem || parent.length <= 1) continue;
      const isBroken = !validate(schemaAt(this.schema, path)!, read(this.value, path)).ok;
      if (isBroken) parent.splice(path.at(-1) as number, 1);
    }
  }

  private failure(issues: OutputIssue[]) {
    return invalidResponse(issues, this.value, JSON.stringify(this.value));
  }
}

/**
 * Reparo progressivo: em vez de refazer o artefato inteiro, refaz só os trechos com problema
 * (um item de lista ou um campo de topo), mantendo o que já está certo. Item que não se conserta
 * é descartado se a lista tiver outros; senão o erro sobe e o passo inteiro é retentado.
 */
export const repair = <T>(schema: z.ZodType<T>, value: unknown, redo: Redo): Promise<T> =>
  new Repair(schema, value, redo).run();
