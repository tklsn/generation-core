import { PromptLocaleNotAvailableError, PromptNotFoundError } from "../errors.js";
import type { FunctionDefinition, PromptLocale } from "../types.js";
import { prompts as ptBR } from "./v1/pt-BR/prompts.js";
import { PROMPT_TOOL_DEFINITIONS } from "./v1/pt-BR/tools.js";

export const PROMPTS_VERSION = "v1";
export { epicFinalTool, userStoriesFinalTool } from "./v1/pt-BR/tools.js";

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

export function listPromptKeys(): string[] {
  return Object.keys(ptBR);
}

export function getToolDefinition(key: string): FunctionDefinition | undefined {
  return PROMPT_TOOL_DEFINITIONS[key];
}

/** Monta o texto do prompt (todos os prompts do pipeline têm tool: o `loop` vira parte do header). */
export function getPrompt(
  key: string,
  params: Record<string, string>,
  locale: PromptLocale = "pt-BR",
): string {
  const entries = registry[locale];
  if (!entries) throw new PromptLocaleNotAvailableError(key, locale);
  const entry = entries[key];
  if (!entry) throw new PromptNotFoundError(key);

  const header = stripMarkdownInstructions(interpolate(entry.prompts.header, params));
  const loopHints = (entry.prompts.loop ?? [])
    .map((step) => stripMarkdownInstructions(interpolate(step, params)))
    .join("\n\n");

  return [header, loopHints, DETAIL_INSTRUCTION].filter(Boolean).join("\n\n");
}
