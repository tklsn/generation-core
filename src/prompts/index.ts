import type { z } from "zod";
import { PromptLocaleNotAvailableError, PromptNotFoundError } from "../domain/errors.js";
import { OUTPUTS } from "../domain/generation/schemas.js";
import type { FunctionDefinition, PromptLocale, PromptTemplate } from "../domain/generation/types.js";
import type { PromptCatalog } from "../ports/generation/PromptCatalog.js";
import { toolFor } from "../ports/generation/structured.js";
import { prompts as v1 } from "./v1/pt-BR/prompts.js";
import { prompts as v2 } from "./v2/pt-BR/prompts.js";

export const PROMPTS_VERSION = "v2";

// Os prompts do pacote só existem em pt-BR (D6).
const PROMPTS_LOCALE: PromptLocale = "pt-BR";

/** Os prompts originais, como vieram do synomilia. O pacote não os usa mais; ficam para quem os lê. */
export const v1Catalog: PromptCatalog = {
  version: "v1",
  get: (key, locale = PROMPTS_LOCALE) => (locale === PROMPTS_LOCALE ? v1[key]?.prompts : undefined),
};

/** Os prompts que o pacote usa quando o catálogo do app não tem a chave. */
export const v2Catalog: PromptCatalog = {
  version: PROMPTS_VERSION,
  get: (key, locale = PROMPTS_LOCALE) => (locale === PROMPTS_LOCALE ? v2[key] : undefined),
};

const DETAIL_INSTRUCTION =
  "Seja extremamente detalhado e completo em todos os campos. " +
  "Preencha cada campo com profundidade máxima, use exemplos concretos, " +
  "evite respostas genéricas ou ilustrativas. " +
  "Quanto mais informação relevante e específica, melhor. " +
  "Não devolva objeto parcial, campos vazios, listas vazias ou apenas o título da seção.";

function interpolate(template: string, params: Record<string, string>): string {
  return template.replace(/%\{(\w+)\}%/g, (_, key: string) => params[key] ?? "");
}

const render = (template: PromptTemplate, params: Record<string, string>) =>
  [template.header, ...(template.loop ?? [])].map((part) => interpolate(part, params)).join("\n\n");

export function listPromptKeys(): string[] {
  return Object.keys(v2);
}

export function getToolDefinition(key: string): FunctionDefinition | undefined {
  const output = (OUTPUTS as Partial<Record<string, { name: string; description: string; schema: z.ZodType }>>)[key];
  return output && toolFor(output.schema, output);
}

/**
 * Monta o texto do prompt. Com `catalog`, a chave é procurada primeiro nele; o texto de lá vai como está, só com
 * os parâmetros trocados. Sem a chave no catálogo, vale o prompt do pacote, com o pedido de detalhe no fim.
 */
export function getPrompt(
  key: string,
  params: Record<string, string>,
  locale: PromptLocale = PROMPTS_LOCALE,
  catalog?: PromptCatalog,
): string {
  const custom = catalog?.get(key, locale);
  if (custom) return render(custom, params);

  if (locale !== PROMPTS_LOCALE) throw new PromptLocaleNotAvailableError(key, locale);
  const own = v2Catalog.get(key);
  if (!own) throw new PromptNotFoundError(key);
  return `${render(own, params)}\n\n${DETAIL_INSTRUCTION}`;
}
