import type { OutputIssue } from "./domain/errors.js";

type JsonRecord = Record<string, unknown>;

/** `features[0].then` */
export function pathText(path: (string | number)[]): string {
  let text = "";
  for (const key of path) {
    if (typeof key === "number") text += `[${key}]`;
    else text += text ? `.${key}` : key;
  }
  return text || "(raiz)";
}

export const describeIssues = (issues: OutputIssue[]) =>
  issues
    .slice(0, 3)
    .map((i) => `campo "${pathText(i.path)}" ${i.message}`)
    .join("; ");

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

// Modelos pequenos copiam o molde do prompt ("<condição>") ou entram em loop ("usaremos", "usaremos"...).
const PLACEHOLDER =
  /^(\s*(<[^>]*>|\[[^\]]*\]|\{[^}]*\}|\([^)]*\))\s*|(o |a )?(benefício|condição|ação|resultado esperado|papel|comportamento|json|resultado|texto|exemplo|nome( da funcionalidade| do cenário)?|descrever a funcionalidade))[.:]?\s*$/i;
const STUTTER = /\b(\p{L}{3,})(?:[\s,;]+\1\b){3,}/iu;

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
