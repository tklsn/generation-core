import * as z from "zod";
import { IncompleteResponseError } from "../../../domain/errors.js";
import type { ChatMessage } from "../../../domain/generation/types.js";
import { describeIssues, pathText } from "../../../json.js";
import { chatStructured, type StructuredOptions } from "../../../ports/generation/structured.js";
import { buildPrompt } from "../../../prompts/index.js";
import { type Texts, textsWith } from "../../../prompts/texts.js";
import { repair } from "../validate.js";
import type { Generation, Generator } from "./types.js";

const MAX_CURRENT_LENGTH = 1200;

export const truncate = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

const correction = (error: IncompleteResponseError, texts: Texts): ChatMessage[] => [
  { role: "assistant", content: error.snippet! },
  { role: "user", content: texts.rejected(error.reason!) },
];

function promptOf({ artifact, context, language, locale, prompts, params }: Generation, texts: Texts): string {
  return buildPrompt(
    artifact,
    { ...params, context, general_instructions: texts.language(language), lang: language },
    locale,
    prompts,
    texts.detail,
  );
}

/** Resposta com campo errado ainda serve de rascunho: `repair` refaz só o que está ruim. */
export function draftOf(error: unknown): unknown {
  if (error instanceof IncompleteResponseError && error.value !== undefined) return error.value;
  throw error;
}

/** Uma chamada ao modelo, com o que vale para a geração toda (provedor, modelo, tokens e cancelamento). */
export const askModel = <T>(
  { provider, model, onUsage, signal }: Generation,
  messages: ChatMessage[],
  schema: z.ZodType<T>,
  options: Pick<StructuredOptions, "name" | "description" | "onChunk">,
): Promise<T> => chatStructured(provider, messages, model, schema, { ...options, onUsage, signal });

/** O artefato inteiro em uma chamada. */
function draftWhole(header: string, generation: Generation) {
  const { artifact, onProgress, feedback } = generation;
  const texts = textsWith(generation.texts);
  const messages: ChatMessage[] = [
    { role: "system", content: header },
    { role: "user", content: texts.start },
  ];
  if (feedback) messages.push(...correction(feedback, texts));

  const { name, description, schema } = artifact;
  return askModel(generation, messages, schema, { name, description, onChunk: onProgress }).catch(draftOf);
}

/** Gera o rascunho com `createDraft` e refaz só os trechos que vierem errados. */
export const generateFrom =
  (createDraft: (header: string, generation: Generation) => Promise<unknown>): Generator =>
  async (generation) => {
    const texts = textsWith(generation.texts);
    const header = promptOf(generation, texts);
    return repair(
      generation.artifact,
      await createDraft(header, generation),
      async (sub, path, current, issues) => {
        // Campo que não veio não tem JSON.
        const json: string | undefined = JSON.stringify(current);
        const request = texts.repair({
          prompt: header,
          path: pathText(path),
          problem: describeIssues(issues),
          current: json && truncate(json, MAX_CURRENT_LENGTH),
        });
        const fixed = await askModel(
          generation,
          [
            { role: "system", content: texts.repairRole },
            { role: "user", content: request },
          ],
          z.object({ value: sub }),
          // `onChunk` vazio só para usar stream: nele o timeout não conta a duração da resposta inteira.
          { name: "corrigir_trecho", onChunk: () => {} },
        );
        return fixed.value;
      },
      generation.filters,
    );
  };

/** Perfil "default": uma chamada de saída estruturada por passo. */
export const generateStructured = generateFrom(draftWhole);
