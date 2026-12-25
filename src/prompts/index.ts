import type { z } from "zod";
import { PromptLocaleNotAvailableError, PromptNotFoundError } from "../domain/errors.js";
import { OUTPUTS } from "../domain/generation/schemas.js";
import type { FunctionDefinition, PromptLocale, PromptTemplate } from "../domain/generation/types.js";
import type { PromptCatalog } from "../ports/generation/PromptCatalog.js";
import { toolFor } from "../ports/generation/structured.js";
import { DEFAULT_TEXTS } from "./texts.js";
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

type PromptSource = { promptRef: string; prompt?: PromptTemplate };

/** Procura no catálogo do app, depois no texto do próprio passo e, por último, nos prompts do pacote. */
function findPrompt({ promptRef, prompt }: PromptSource, locale = PROMPTS_LOCALE, catalog?: PromptCatalog) {
  const custom = catalog?.get(promptRef, locale) ?? prompt;
  if (custom) return { template: custom, isFromPackage: false };

  if (locale !== PROMPTS_LOCALE) throw new PromptLocaleNotAvailableError(promptRef, locale);
  const own = v2Catalog.get(promptRef);
  if (!own) throw new PromptNotFoundError(promptRef);
  return { template: own, isFromPackage: true };
}

/** Falha antes de qualquer chamada ao modelo se não houver prompt. */
export function requirePrompt(spec: PromptSource, locale?: PromptLocale, catalog?: PromptCatalog): void {
  findPrompt(spec, locale, catalog);
}

/** Só o prompt do pacote leva o pedido de detalhe no fim; o do app vai como está, com os parâmetros trocados. */
export function buildPrompt(
  spec: PromptSource,
  params: Record<string, string>,
  locale?: PromptLocale,
  catalog?: PromptCatalog,
  detail = DEFAULT_TEXTS.detail,
): string {
  const { template, isFromPackage } = findPrompt(spec, locale, catalog);
  const text = render(template, params);
  return isFromPackage ? `${text}\n\n${detail}` : text;
}

/**
 * Monta o texto do prompt. Com `catalog`, a chave é procurada primeiro nele; o texto de lá vai como está, só com
 * os parâmetros trocados. Sem a chave no catálogo, vale o prompt do pacote, com o pedido de detalhe no fim.
 */
export function getPrompt(
  key: string,
  params: Record<string, string>,
  locale?: PromptLocale,
  catalog?: PromptCatalog,
): string {
  return buildPrompt({ promptRef: key }, params, locale, catalog);
}
