import type { FunctionDefinition } from "./types.js";

type JsonRecord = Record<string, unknown>;

// ── Validação do resultado de uma tool (portado de deck/.../artifact_generation.ts) ──

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function parseJsonObject(raw: string): JsonRecord | null {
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

function describeProblem(value: unknown, schema: Record<string, unknown> | undefined, path: string): string | null {
  if (isLooseSchemaComplete(value, schema)) return null;
  if (schema?.type === "object" && value && typeof value === "object" && !Array.isArray(value)) {
    const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const required = Array.isArray(schema.required) ? (schema.required as unknown[]) : [];
    for (const key of required) {
      if (typeof key !== "string") continue;
      const inner = describeProblem((value as JsonRecord)[key], properties[key], path ? `${path}.${key}` : key);
      if (inner) return inner;
    }
  }
  return `campo "${path || "(raiz)"}" vazio ou ausente`;
}

/** Diz por que o resultado de uma tool foi rejeitado; `null` se está aceitável. */
export function describeToolResultProblem(raw: string, toolDefinition: FunctionDefinition): string | null {
  const parsed = parseJsonObject(raw);
  if (!parsed) return "JSON inválido";
  return describeProblem(parsed, toolDefinition.parameters, "");
}

function isLooseSchemaComplete(value: unknown, schema: Record<string, unknown> | undefined): boolean {
  if (!schema || typeof schema !== "object") {
    if (typeof value === "string") return normalizeText(value).length >= 4;
    if (Array.isArray(value)) return value.length > 0;
    return value !== null && value !== undefined;
  }

  const type = schema.type;

  if (type === "string") {
    return typeof value === "string" && normalizeText(value).length > 0;
  }

  if (type === "array") {
    if (!Array.isArray(value) || value.length === 0) return false;
    const itemSchema =
      schema.items && typeof schema.items === "object"
        ? (schema.items as Record<string, unknown>)
        : undefined;
    return value.some((item) => isLooseSchemaComplete(item, itemSchema));
  }

  if (type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const record = value as JsonRecord;
    const properties =
      schema.properties && typeof schema.properties === "object"
        ? (schema.properties as Record<string, Record<string, unknown>>)
        : {};
    const required = Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [];
    return required.every((key) => isLooseSchemaComplete(record[key], properties[key]));
  }

  return value !== null && value !== undefined;
}

export function isStructuredToolResultAcceptable(
  raw: string,
  toolDefinition: FunctionDefinition,
): boolean {
  const parsed = parseJsonObject(raw);
  if (!parsed) return false;
  return isLooseSchemaComplete(parsed, toolDefinition.parameters);
}

// ── JSON parcial em streaming (portado de deck/.../partial_json.ts) ──

interface Comma {
  index: number;
  stack: string;
}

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
  const commas: Comma[] = [];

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

  const candidates: unknown[] = [close(text, stack, inString)];
  for (let i = commas.length - 1; i >= 0 && candidates[candidates.length - 1] === undefined; i--) {
    const c = commas[i]!;
    candidates.push(close(text.slice(0, c.index), c.stack, false));
  }

  const parsed = candidates.find((c) => c !== undefined);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as JsonRecord)
    : null;
}
