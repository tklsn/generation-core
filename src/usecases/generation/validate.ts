import { z } from "zod";
import { IncompleteResponseError, type OutputIssue } from "../../domain/errors.js";
import { findJunk } from "../../json.js";
import { describeIssues, issuesOf, pathText } from "../../ports/generation/structured.js";

type Path = (string | number)[];

export type Validation<T> = { ok: true; value: T } | { ok: false; issues: OutputIssue[] };

/** zod (forma e campos vazios) + molde copiado/loop/itens repetidos. */
export function validate<T>(schema: z.ZodType<T>, value: unknown): Validation<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
  const junk = findJunk(parsed.data);
  return junk ? { ok: false, issues: [junk] } : { ok: true, value: parsed.data };
}

/** Menor trecho que dá para refazer sozinho: o item da lista (`features[0]`) ou o campo de topo (`overview`). */
export function unitOf(path: Path): Path {
  const at = path.findIndex((p, i) => i > 0 && typeof p === "number");
  return at >= 0 ? path.slice(0, at + 1) : path.slice(0, 1);
}

/** O schema zod no `path` (entra em objetos e listas). */
export function schemaAt(schema: z.ZodType, path: Path): z.ZodType | undefined {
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

function write(root: any, path: Path, value: unknown, remove = false) {
  const parent = read(root, path.slice(0, -1));
  const key = path.at(-1)!;
  if (remove && Array.isArray(parent)) parent.splice(key as number, 1);
  else parent[key] = value;
}

/** Refaz o trecho `path`: recebe o schema dele, o valor atual (inválido) e os problemas; devolve o novo valor. */
export type Redo = (sub: z.ZodType, path: Path, current: unknown, issues: OutputIssue[]) => Promise<unknown>;

/**
 * Reparo progressivo: em vez de refazer o artefato inteiro, refaz só os trechos com problema
 * (um item de lista ou um campo de topo), mantendo o que já está certo. Item que não se conserta
 * é descartado se a lista tiver outros; senão o erro sobe e o passo inteiro é retentado.
 */
export async function repair<T>(schema: z.ZodType<T>, value: unknown, redo: Redo, rounds = 3): Promise<T> {
  let issues: OutputIssue[] = [];
  for (let round = 0; round <= rounds; round++) {
    const result = validate(schema, value);
    if (result.ok) return result.value;
    issues = result.issues;
    if (round === rounds) break;

    // Do último para o primeiro: refazer ou descartar um item não desloca os que ainda faltam.
    const units = new Map<string, { path: Path; issues: OutputIssue[] }>();
    for (const issue of issues) {
      const path = unitOf(issue.path);
      if (path.length === 0) throw error(issues, value);
      units.set(JSON.stringify(path), { path, issues: [...(units.get(JSON.stringify(path))?.issues ?? []), issue] });
    }
    const ordered = [...units.values()].sort((a, b) => (b.path.at(-1)! > a.path.at(-1)! ? 1 : -1));
    for (const { path, issues: why } of ordered) {
      const sub = schemaAt(schema, path);
      if (!sub) throw error(issues, value);
      try {
        const next = await redo(sub, path, read(value, path), why);
        const ok = validate(sub, next);
        if (ok.ok) write(value, path, ok.value);
      } catch (e) {
        if (!(e instanceof IncompleteResponseError)) throw e;
      }
    }
    // Último round: o que ainda não serve é descartado quando é item de lista com irmãos.
    if (round === rounds - 1) {
      const left = validate(schema, value);
      if (!left.ok) {
        for (const { path } of ordered) {
          const parent = read(value, path.slice(0, -1));
          const stillBad = !validate(schemaAt(schema, path)!, read(value, path)).ok;
          if (stillBad && typeof path.at(-1) === "number" && Array.isArray(parent) && parent.length > 1)
            write(value, path, undefined, true);
        }
      }
    }
  }
  throw error(issues, value);
}

const error = (issues: OutputIssue[], value: unknown) =>
  Object.assign(new IncompleteResponseError(describeIssues(issues), JSON.stringify(value)), { issues, value });

export { describeIssues, pathText };
