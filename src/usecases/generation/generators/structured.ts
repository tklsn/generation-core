import { z } from "zod";
import { IncompleteResponseError } from "../../../domain/errors.js";
import type { ChatMessage } from "../../../domain/generation/types.js";
import { describeIssues, pathText } from "../../../json.js";
import { chatStructured } from "../../../ports/generation/structured.js";
import { getPrompt } from "../../../prompts/index.js";
import { repair } from "../validate.js";
import type { Generator } from "./types.js";

const langInstruction = (language: string) => `Você deve retornar os resultados no seguinte idioma: ${language}`;

const fit = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);

const correction = (error: IncompleteResponseError): ChatMessage[] => [
  { role: "assistant", content: error.snippet! },
  { role: "user", content: `Sua resposta foi rejeitada: ${error.reason}. Refaça corrigindo isso.` },
];

/**
 * Perfil "default": uma chamada de saída estruturada por passo. O que vier com campo ruim é refeito só naquele
 * campo ou item (`repair`), em vez de refazer o artefato inteiro; o que já estava certo fica.
 */
export const generateStructured: Generator = async ({
  state,
  step,
  model,
  provider,
  onUsage,
  contextMode = "accumulated",
  onProgress,
  feedback,
  prompts,
  params,
}) => {
  // O `loop` do prompt já está dentro do header (ver prompts/index.ts).
  const header = getPrompt(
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
  const messages: ChatMessage[] = [
    { role: "system", content: header },
    { role: "user", content: "Execute a tarefa descrita acima." },
  ];
  if (feedback) messages.push(...correction(feedback));

  let value: unknown;
  try {
    value = await chatStructured(provider, messages, model, step.schema, {
      name: step.name,
      description: step.description,
      onChunk: onProgress,
      onUsage,
    });
  } catch (error) {
    if (!(error instanceof IncompleteResponseError) || error.value === undefined) throw error;
    value = error.value;
  }

  return repair(step.schema, value, async (sub, path, current, issues) => {
    const fixed = await chatStructured(
      provider,
      [
        { role: "system", content: "Você corrige um trecho de um JSON. Responda só com a ferramenta." },
        {
          role: "user",
          content:
            `${header}\n\nO trecho «${pathText(path)}» veio com problema: ${describeIssues(issues)}.\n` +
            `Valor atual: ${fit(JSON.stringify(current) ?? "ausente", 1200)}\nRefaça somente esse trecho.`,
        },
      ],
      model,
      z.object({ value: sub }),
      { name: "corrigir_trecho", onChunk: () => {}, onUsage },
    );
    return fixed.value;
  });
};
