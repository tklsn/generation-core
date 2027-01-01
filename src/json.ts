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

/** O mesmo objeto, em texto: a resposta como veio ou, se havia mais coisa em volta, só o objeto. */
export function extractJson(raw: string): string | null {
  if (parseObject(raw)) return raw;
  const found = parseJsonObject(raw);
  return found && JSON.stringify(found);
}

/** O id dos componentes da arquitetura é do app: fica fora do texto mostrado e do que vai ao modelo. */
export function withoutComponentIds(components: unknown): unknown {
  if (!Array.isArray(components)) return components;
  return components.map((component: unknown) => {
    // `technology` separa o componente da arquitetura de uma lista `components` criada pelo app.
    if (typeof component !== "object" || component === null || !("technology" in component)) return component;
    const { id: _id, ...rest } = component as Record<string, unknown>;
    return rest;
  });
}
