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

function parseObject(text: string): JsonRecord | null {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Fim do trecho `{…}` que começa em `start`, sem contar as chaves que estão dentro de strings; -1 se não fecha. */
function endOfBraces(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

/** O objeto JSON de um texto; se houver mais coisa em volta, o primeiro trecho `{…}` que for um objeto válido. */
export function parseJsonObject(raw: string): JsonRecord | null {
  const whole = parseObject(raw);
  if (whole) return whole;

  let start = raw.indexOf("{");
  while (start >= 0) {
    const end = endOfBraces(raw, start);
    if (end < 0) return null;
    const parsed = parseObject(raw.slice(start, end));
    if (parsed) return parsed;
    start = raw.indexOf("{", end);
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
  /^(\s*(<[^>]*>|\[[^\]]*\]|\{[^}]*\}|\([^)]*\))\s*|(o |a )?(benefício|condição|ação|resultado esperado|papel|comportamento|resultado|texto|exemplo|nome( da funcionalidade| do cenário)?|descrever a funcionalidade))[.:]?\s*$/i;
const STUTTER = /\b(\p{L}{3,})(?:[\s,;]+\1\b){3,}/iu;
// "[LGPD]" é uma sigla, não um molde; "[NOME]" continua sendo molde, pela palavra.
const BRACKETED_ACRONYM = /^\s*\[([A-Z0-9]{2,6})\]\s*$/;
const MIN_COPIES = 3;

const isPlaceholder = (text: string) => PLACEHOLDER.test(BRACKETED_ACRONYM.exec(text)?.[1] ?? text);

const normalizeText = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

/** Posições dos textos que repetem um anterior, quando o mesmo texto aparece `MIN_COPIES` vezes ou mais. */
function copiesIn(list: unknown[]): number[] {
  const positions = new Map<string, number[]>();
  list.forEach((item, i) => {
    if (typeof item !== "string") return;
    const text = normalizeText(item);
    positions.set(text, [...(positions.get(text) ?? []), i]);
  });
  return [...positions.values()].filter((found) => found.length >= MIN_COPIES).flatMap((found) => found.slice(1));
}

/** Tira das listas os itens repetidos. Lista com um texto só fica como está: é um loop, e `findJunk` a rejeita. */
export function dropCopies(value: unknown): unknown {
  if (Array.isArray(value)) {
    const copies = new Set(copiesIn(value));
    const isLoop = copies.size === value.length - 1;
    return value.filter((_, i) => isLoop || !copies.has(i)).map(dropCopies);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, dropCopies(child)]));
  }
  return value;
}

/** Todos os trechos copiados do molde ou em loop. */
export function findJunk(value: unknown, path: (string | number)[] = []): OutputIssue[] {
  if (typeof value === "string") {
    if (isPlaceholder(value)) return [{ path, message: `repete o molde do prompt ("${value.trim().slice(0, 40)}")` }];
    if (STUTTER.test(value)) return [{ path, message: "repete a mesma palavra várias vezes" }];
    return [];
  }
  if (Array.isArray(value)) {
    const [copy] = copiesIn(value);
    if (copy !== undefined) return [{ path: [...path, copy], message: "é o mesmo item repetido" }];
    return value.flatMap((item, i) => findJunk(item, [...path, i]));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => findJunk(child, [...path, key]));
  }
  return [];
}
