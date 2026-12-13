import type { Shot } from "./shots.js";

const STOPWORDS = new Set(["com", "das", "dos", "para", "por", "uma", "que", "meu", "meus", "minha", "minhas"]);

/** Chave de repetição: os radicais das palavras, sem ordem. "Relatório de gasto" = "Gastos: relatórios". */
export const key = (text: string) =>
  [
    ...new Set(
      text
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word.length > 2 && !STOPWORDS.has(word))
        .map((word) => word.slice(0, 5)),
    ),
  ]
    .sort()
    .join(" ");

/** Linhas úteis da resposta: sem numeração, título, recusa, repetição ou cópia do exemplo. */
export function parseLines(raw: string, shots: Shot[] = []): string[] {
  const seen = new Set(shots.flatMap(([, answer]) => answer.split("\n")).map((l) => key(clean(l))));
  return raw
    .split("\n")
    .map(clean)
    .filter((line) => {
      const k = key(line);
      if (!k || line.endsWith(":") || /^(i'm|i am|sure\b|claro\b|aqui est|como (uma )?ia\b)/i.test(line)) return false;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

function clean(line: string): string {
  return line
    .replace(/^\s*(\d+[.)]|[-*•#]+)\s*/, "")
    .replace(/\*\*/g, "")
    .replace(/^["“]|["”.;]+$/g, "")
    .trim();
}

/** Os itens de `lines` que ainda não estão em `known`. */
export const fresh = (lines: string[], known: string[]) =>
  lines.filter((line) => !known.some((k) => key(k) === key(line)));

export const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `map` em sequência: servidor local atende um pedido por vez. */
export async function each<T, R>(values: T[], fn: (value: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (const [i, value] of values.entries()) out.push(await fn(value, i));
  return out;
}
