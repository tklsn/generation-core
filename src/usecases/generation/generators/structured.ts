import * as z from "zod";
import { IncompleteResponseError } from "../../../domain/errors.js";
import type { ChatMessage } from "../../../domain/generation/types.js";
import { describeIssues, pathText } from "../../../json.js";
import { chatStructured } from "../../../ports/generation/structured.js";
import { getPrompt } from "../../../prompts/index.js";
import { repair } from "../validate.js";
import type { Generation, Generator } from "./types.js";

const langInstruction = (language: string) => `Você deve retornar os resultados no seguinte idioma: ${language}`;

const MAX_CURRENT_LENGTH = 1200;

export const truncate = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

const correction = (error: IncompleteResponseError): ChatMessage[] => [
  { role: "assistant", content: error.snippet! },
  { role: "user", content: `Sua resposta foi rejeitada: ${error.reason}. Refaça corrigindo isso.` },
];

function promptOf({ artifact, context, language, prompts, params }: Generation): string {
  return getPrompt(
    artifact.promptRef,
    { ...params, context, general_instructions: langInstruction(language), lang: language },
    undefined,
    prompts,
  );
}

/** Resposta com campo errado ainda serve de rascunho: `repair` refaz só o que está ruim. */
export function draftOf(error: unknown): unknown {
  if (error instanceof IncompleteResponseError && error.value !== undefined) return error.value;
  throw error;
}

/** O artefato inteiro em uma chamada. */
function draftWhole(header: string, { artifact, model, provider, onUsage, onProgress, feedback }: Generation) {
  const messages: ChatMessage[] = [
    { role: "system", content: header },
    { role: "user", content: "Execute a tarefa descrita acima." },
  ];
  if (feedback) messages.push(...correction(feedback));

  return chatStructured(provider, messages, model, artifact.schema, {
    name: artifact.name,
    description: artifact.description,
    onChunk: onProgress,
    onUsage,
  }).catch(draftOf);
}

/** Gera o rascunho com `createDraft` e refaz só os trechos que vierem errados. */
export const generateFrom =
  (createDraft: (header: string, generation: Generation) => Promise<unknown>): Generator =>
  async (generation) => {
    const { artifact, model, provider, onUsage } = generation;
    const header = promptOf(generation);
    return repair(artifact.schema, await createDraft(header, generation), async (sub, path, current, issues) => {
      const fixed = await chatStructured(
        provider,
        [
          { role: "system", content: "Você corrige um trecho de um JSON. Responda só com a ferramenta." },
          {
            role: "user",
            content:
              `${header}\n\nO trecho «${pathText(path)}» veio com problema: ${describeIssues(issues)}.\n` +
              `Valor atual: ${truncate(JSON.stringify(current) ?? "ausente", MAX_CURRENT_LENGTH)}\nRefaça somente esse trecho.`,
          },
        ],
        model,
        z.object({ value: sub }),
        // `onChunk` vazio só para usar stream: nele o timeout não conta a duração da resposta inteira.
        { name: "corrigir_trecho", onChunk: () => {}, onUsage },
      );
      return fixed.value;
    });
  };

/** Perfil "default": uma chamada de saída estruturada por passo. */
export const generateStructured = generateFrom(draftWhole);
