import type { OutputIssue } from "./domain/errors.js";

/** Regra do app para cada texto da resposta. Devolve o motivo da recusa, ou `undefined` para aceitar. */
export type TextFilter = (text: string) => string | undefined;

// Modelos pequenos copiam o molde do prompt ("<condição>") ou entram em loop ("usaremos", "usaremos"...).
const IN_BRACKETS = /^\s*(<[^>]*>|\[[^\]]*\]|\{[^}]*\}|\([^)]*\))\s*[.:]?\s*$/;
const TEMPLATE_WORD =
  /^(o |a )?(benefício|condição|ação|resultado esperado|papel|comportamento|resultado|texto|exemplo|nome( da funcionalidade| do cenário)?|descrever a funcionalidade)[.:]?\s*$/i;
const STUTTER = /\b(\p{L}{3,})(?:[\s,;]+\1\b){3,}/iu;
// "[LGPD]" é uma sigla, não um molde; "[NOME]" continua sendo molde, pela palavra.
const BRACKETED_ACRONYM = /^\s*\[([A-Z0-9]{2,6})\]\s*$/;
const MIN_COPIES = 3;

function isPlaceholder(text: string): boolean {
  const acronym = BRACKETED_ACRONYM.exec(text)?.[1];
  return acronym ? TEMPLATE_WORD.test(acronym) : IN_BRACKETS.test(text) || TEMPLATE_WORD.test(text);
}

const normalizeText = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

/** Posições dos textos que repetem um anterior, quando o mesmo texto aparece `MIN_COPIES` vezes ou mais. */
function copiesIn(list: unknown[]): number[] {
  const positions = new Map<string, number[]>();
  list.forEach((item, i) => {
    if (typeof item !== "string") return;
    const text = normalizeText(item);
    const found = positions.get(text);
    if (found) found.push(i);
    else positions.set(text, [i]);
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

function rejectionOf(text: string, filters: TextFilter[]): string | undefined {
  if (isPlaceholder(text)) return `repete o molde do prompt ("${text.trim().slice(0, 40)}")`;
  if (STUTTER.test(text)) return "repete a mesma palavra várias vezes";
  for (const filter of filters) {
    const reason = filter(text);
    if (reason !== undefined) return reason;
  }
}

/** Todos os trechos copiados do molde, em loop ou recusados pelos filtros do app. */
export function findJunk(value: unknown, filters: TextFilter[] = [], path: (string | number)[] = []): OutputIssue[] {
  if (typeof value === "string") {
    const message = rejectionOf(value, filters);
    return message === undefined ? [] : [{ path, message }];
  }
  if (Array.isArray(value)) {
    const [copy] = copiesIn(value);
    if (copy !== undefined) return [{ path: [...path, copy], message: "é o mesmo item repetido" }];
    return value.flatMap((item, i) => findJunk(item, filters, [...path, i]));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => findJunk(child, filters, [...path, key]));
  }
  return [];
}
