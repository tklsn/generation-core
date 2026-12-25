import type { OutputIssue } from "./domain/errors.js";
import type { FunctionDefinition } from "./domain/generation/types.js";

type JsonRecord = Record<string, unknown>;

/** `features[0].then` */
export const pathText = (path: (string | number)[]) =>
  path.reduce<string>((acc, p) => (typeof p === "number" ? `${acc}[${p}]` : acc ? `${acc}.${p}` : p), "") || "(raiz)";

export const describeIssues = (issues: OutputIssue[]) =>
  issues
    .slice(0, 3)
    .map((i) => `campo "${pathText(i.path)}" ${i.message}`)
    .join("; ");

// ── Validação do resultado de uma tool (portado de deck/.../artifact_generation.ts) ──

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function parseJsonObject(raw: string): JsonRecord | null {
  const trimmed = raw.trim();
  const candidates = [trimmed];
  const match = trimmed.match(/\{[\s\S]*\}/);
  if (match && match[0] !== trimmed) candidates.push(match[0]);

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as JsonRecord;
      }
    } catch {
      continue;
    }
  }
  return null;
}

/** O objeto JSON de uma resposta (crases ou texto em volta saem); `null` se não houver. */
export function extractJson(raw: string): string | null {
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    return JSON.stringify(parsed);
  }
}

/** Primeiro campo obrigatório vazio ou ausente; `null` se o valor atende ao schema. */
function findProblem(value: unknown, schema: JsonRecord | undefined, path: string): string | null {
  const problem = `campo "${path || "(raiz)"}" vazio ou ausente`;
  switch (schema?.type) {
    case "string":
      return typeof value === "string" && normalizeText(value) ? null : problem;
    case "array": {
      const items = schema.items as JsonRecord | undefined;
      if (!Array.isArray(value)) return problem;
      // Basta um item bom. Se nenhum for, o motivo é o do primeiro item (aponta o campo exato, para o modelo corrigir).
      let first: string | null = null;
      for (let i = 0; i < value.length; i++) {
        const inner = findProblem(value[i], items, `${path}[${i}]`);
        if (!inner) return null;
        first ??= inner;
      }
      return first ?? problem;
    }
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return problem;
      const properties = (schema.properties ?? {}) as Record<string, JsonRecord>;
      for (const key of (schema.required ?? []) as string[]) {
        const inner = findProblem((value as JsonRecord)[key], properties[key], path ? `${path}.${key}` : key);
        if (inner) return inner;
      }
      return null;
    }
    default:
      if (!schema && typeof value === "string") return normalizeText(value).length >= 4 ? null : problem;
      if (!schema && Array.isArray(value)) return value.length > 0 ? null : problem;
      return value === null || value === undefined ? problem : null;
  }
}

// Modelos pequenos copiam o molde do prompt ("<condição>") ou entram em loop ("usaremos", "usaremos"...).
const PLACEHOLDER =
  /^(\s*(<[^>]*>|\[[^\]]*\]|\{[^}]*\}|\([^)]*\))\s*|(o |a )?(benefício|condição|ação|resultado esperado|papel|comportamento|json|resultado|texto|exemplo|nome( da funcionalidade| do cenário)?|descrever a funcionalidade))[.:]?\s*$/i;
const STUTTER = /\b(\p{L}{3,})(?:[\s,;]+\1\b){3,}/iu;

/** Primeiro texto que é molde copiado, palavra em loop ou item repetido; `null` se não houver. */
export function findJunk(value: unknown, path: (string | number)[] = []): OutputIssue | null {
  if (typeof value === "string") {
    if (PLACEHOLDER.test(value)) return { path, message: `repete o molde do prompt ("${value.trim().slice(0, 40)}")` };
    if (STUTTER.test(value)) return { path, message: "repete a mesma palavra várias vezes" };
    return null;
  }
  if (Array.isArray(value)) {
    const texts = value.filter((v): v is string => typeof v === "string").map((v) => normalizeText(v).toLowerCase());
    const repeated = texts.findIndex((t, i) => texts.indexOf(t) !== i && texts.filter((x) => x === t).length >= 3);
    if (repeated >= 0) return { path: [...path, repeated], message: "é o mesmo item repetido" };
    for (let i = 0; i < value.length; i++) {
      const junk = findJunk(value[i], [...path, i]);
      if (junk) return junk;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const junk = findJunk(v, [...path, k]);
      if (junk) return junk;
    }
  }
  return null;
}

/** Diz por que o resultado de uma tool foi rejeitado; `null` se está aceitável. */
export function describeToolResultProblem(raw: string, toolDefinition: FunctionDefinition): string | null {
  const parsed = parseJsonObject(raw);
  if (!parsed) return "JSON inválido";
  const junk = findJunk(parsed);
  return findProblem(parsed, toolDefinition.parameters, "") ?? (junk && describeIssues([junk]));
}

export function isStructuredToolResultAcceptable(raw: string, toolDefinition: FunctionDefinition): boolean {
  return describeToolResultProblem(raw, toolDefinition) === null;
}

// ── JSON parcial em streaming (portado de deck/.../partial_json.ts) ──

function close(text: string, stack: string, inString: boolean): unknown {
  let out = text;
  if (inString) {
    if (out.endsWith("\\")) out = out.slice(0, -1);
    out += '"';
  }
  out = out.trimEnd();
  if (out.endsWith(",")) out = out.slice(0, -1);
  if (out.endsWith(":")) out += "null";
  for (let i = stack.length - 1; i >= 0; i--) out += stack[i] === "{" ? "}" : "]";
  try {
    return JSON.parse(out);
  } catch {
    return undefined;
  }
}

/**
 * Melhor esforço para ler um JSON objeto ainda incompleto (streaming): fecha
 * strings/objetos/arrays abertos e, se ainda inválido, volta para a última
 * vírgula segura. Retorna null se não houver objeto legível.
 */
export function parsePartialJson(raw: string): JsonRecord | null {
  const text = raw.trim();
  if (!text.startsWith("{")) return null;

  let stack = "";
  let inString = false;
  let escaped = false;
  const commas: { index: number; stack: string }[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack += ch;
    else if (ch === "}" || ch === "]") stack = stack.slice(0, -1);
    else if (ch === ",") commas.push({ index: i, stack });
  }

  let parsed = close(text, stack, inString);
  for (let i = commas.length - 1; i >= 0 && parsed === undefined; i--) {
    const c = commas[i]!;
    parsed = close(text.slice(0, c.index), c.stack, false);
  }

  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as JsonRecord) : null;
}
