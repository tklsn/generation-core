import { z } from "zod";
import { IncompleteResponseError } from "../../../domain/errors.js";
import type { ChatMessage } from "../../../domain/generation/types.js";
import { describeIssues, pathText } from "../../../json.js";
import { chatStructured } from "../../../ports/generation/structured.js";
import { getPrompt } from "../../../prompts/index.js";
import { repair } from "../validate.js";
import type { Generation, Generator } from "./types.js";

const langInstruction = (language: string) => `Você deve retornar os resultados no seguinte idioma: ${language}`;

const MAX_CURRENT_LENGTH = 1200;

export const fit = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

const correction = (error: IncompleteResponseError): ChatMessage[] => [
  { role: "assistant", content: error.snippet! },
  { role: "user", content: `Sua resposta foi rejeitada: ${error.reason}. Refaça corrigindo isso.` },
];

function promptOf({ state, step, contextMode = "accumulated", prompts, params }: Generation): string {
  return getPrompt(
    step.promptRef,
    {
      ...params,
      context: step.context(contextMode),
      general_instructions: langInstruction(state.language),
      lang: state.language,
    },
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
function draftWhole(header: string, { step, model, provider, onUsage, onProgress, feedback }: Generation) {
  const messages: ChatMessage[] = [
    { role: "system", content: header },
    { role: "user", content: "Execute a tarefa descrita acima." },
  ];
  if (feedback) messages.push(...correction(feedback));

  return chatStructured(provider, messages, model, step.schema, {
    name: step.name,
    description: step.description,
    onChunk: onProgress,
    onUsage,
  }).catch(draftOf);
}

/** Gera o rascunho com `createDraft` e refaz só os trechos que vierem errados. */
export const generateFrom =
  (createDraft: (header: string, generation: Generation) => Promise<unknown>): Generator =>
  async (generation) => {
    const { step, model, provider, onUsage } = generation;
    const header = promptOf(generation);
    return repair(step.schema, await createDraft(header, generation), async (sub, path, current, issues) => {
      const fixed = await chatStructured(
        provider,
        [
          { role: "system", content: "Você corrige um trecho de um JSON. Responda só com a ferramenta." },
          {
            role: "user",
            content:
              `${header}\n\nO trecho «${pathText(path)}» veio com problema: ${describeIssues(issues)}.\n` +
              `Valor atual: ${fit(JSON.stringify(current) ?? "ausente", MAX_CURRENT_LENGTH)}\nRefaça somente esse trecho.`,
          },
        ],
        model,
        z.object({ value: sub }),
        { name: "corrigir_trecho", onChunk: () => {}, onUsage },
      );
      return fixed.value;
    });
  };

/** Perfil "default": uma chamada de saída estruturada por passo. */
export const generateStructured = generateFrom(draftWhole);
