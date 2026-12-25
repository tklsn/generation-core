import { PromptLocaleNotAvailableError, PromptNotFoundError } from "../domain/errors.js";
import type { FunctionDefinition, PromptLocale } from "../domain/generation/types.js";
import { prompts as ptBR } from "./v1/pt-BR/prompts.js";
import type { z } from "zod";
import { OUTPUTS } from "../domain/generation/schemas.js";
import type { PromptCatalog, PromptTemplate } from "../ports/generation/PromptCatalog.js";
import { toolFor } from "../ports/generation/structured.js";

export const PROMPTS_VERSION = "v1";

// v1: só pt-BR (D6). Para adicionar en-US: criar v1/en-US/ e registrar aqui.
const registry: Partial<Record<PromptLocale, typeof ptBR>> = { "pt-BR": ptBR };

function interpolate(template: string, params: Record<string, string>): string {
  return template.replace(/%\{(\w+)\}%/g, (_, key: string) => params[key] ?? "");
}

// Os prompts originais pedem "em markdown", mas a saída é JSON via tool: remove o pedido.
function stripMarkdownInstructions(text: string): string {
  return text
    .replace(/A resposta deve ser um arquivo em formad[oa] markdown[^.]*\.\s*/gi, "")
    .replace(/não quero texto do agente, a resposta deve ser apenas o arquivo\.\s*/gi, "")
    .replace(/Responda em markdown\.\s*/gi, "")
    .replace(/retorne o resultado completo em markdown\.\s*/gi, "")
    .replace(/ em formato markdown/gi, "")
    .replace(/ em markdown/gi, "")
    .replace(/devolva em formato markdown /gi, "devolva ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const DETAIL_INSTRUCTION =
  "Seja extremamente detalhado e completo em todos os campos. " +
  "Preencha cada campo com profundidade máxima, use exemplos concretos, " +
  "evite respostas genéricas ou ilustrativas. " +
  "Quanto mais informação relevante e específica, melhor. " +
  "Nao devolva objeto parcial, campos vazios, listas vazias ou apenas o titulo da secao.";

/** Os prompts v1 que vêm no pacote, como catálogo. `getPrompt` cai neles quando outro catálogo não tem a chave. */
export const v1Catalog: PromptCatalog = {
  version: PROMPTS_VERSION,
  get: (key, locale = "pt-BR") => registry[locale]?.[key]?.prompts,
};

const render = (template: PromptTemplate, params: Record<string, string>) =>
  [template.header, ...(template.loop ?? [])].map((part) => interpolate(part, params)).join("\n\n");

export function listPromptKeys(): string[] {
  return Object.keys(ptBR);
}

export function getToolDefinition(key: string): FunctionDefinition | undefined {
  const output = (OUTPUTS as Partial<Record<string, { name: string; description: string; schema: z.ZodType }>>)[key];
  return output && toolFor(output.schema, output);
}

/**
 * Monta o texto do prompt (todos os prompts do pipeline têm tool: o `loop` vira parte do header).
 * Com `catalog`, a chave é procurada primeiro nele; o texto de lá vai como está, só com os parâmetros trocados.
 * Sem a chave no catálogo, vale o v1 do pacote, com os ajustes de sempre.
 */
export function getPrompt(
  key: string,
  params: Record<string, string>,
  locale: PromptLocale = "pt-BR",
  catalog?: PromptCatalog,
): string {
  const custom = catalog?.get(key, locale);
  if (custom) return render(custom, params);

  const entries = registry[locale];
  if (!entries) throw new PromptLocaleNotAvailableError(key, locale);
  const entry = entries[key];
  if (!entry) throw new PromptNotFoundError(key);

  // O contexto entra só depois da limpeza: ela é para o nosso texto, não para o material do usuário.
  const { context = "", ...ownParams } = params;
  const renderOwn = (template: string) => {
    const cleaned = stripMarkdownInstructions(interpolate(template, { ...ownParams, context: "%{context}%" }));
    return interpolate(cleaned, { context });
  };
  const header = renderOwn(entry.prompts.header);
  const loopHints = (entry.prompts.loop ?? []).map(renderOwn).join("\n\n");

  return [header, loopHints, DETAIL_INSTRUCTION].filter(Boolean).join("\n\n");
}
