import * as z from "zod";
import { IncompleteResponseError, ResponseTruncatedError } from "../../../domain/errors.js";
import { chatStructured } from "../../../ports/generation/structured.js";
import { draftOf, generateFrom, truncate } from "./structured.js";
import type { Generation } from "./types.js";

const MAX_DRAFT_LENGTH = 1200;

const USE_ALL_MATERIAL =
  "Aproveite todas as decisões, regras, números e nomes que estão no material, inclusive os menos apoiados. " +
  "Não invente o que contradiz o material.";

const SHORTER = "Sua resposta anterior passou do limite de tamanho. Responda com menos itens e textos mais curtos.";

/** Listas que alimentam o resto do projeto: o que faltar nelas não chega ao BDD nem às histórias. */
const KEY_LISTS: Record<string, string> = {
  "sofia:starter:expand-prompt": "features",
  "sofia:starter:epic-map": "epics",
};

type NamedItem = { name: string };

const nameKey = ({ name }: NamedItem) => name.trim().toLowerCase();

const isNamedList = (value: unknown): value is NamedItem[] =>
  Array.isArray(value) && value.every((item) => typeof item?.name === "string");

const isBadResponse = (error: unknown) =>
  error instanceof IncompleteResponseError || error instanceof ResponseTruncatedError;

/** Uma chamada por campo de topo. Campo que não vier fica ausente, e `repair` o pede de novo. */
async function draftByField(header: string, { artifact, model, provider, onUsage, onProgress }: Generation) {
  const { shape } = artifact.schema as z.ZodObject<Record<string, z.ZodType>>;
  const draft: Record<string, unknown> = {};

  const ask = async (field: string, request: string): Promise<unknown> => {
    const answer = await chatStructured(
      provider,
      [
        { role: "system", content: header },
        { role: "user", content: request },
      ],
      model,
      z.object({ [field]: shape[field]! }),
      { name: artifact.name, description: artifact.description, onChunk: onProgress, onUsage },
    ).catch(draftOf);
    return (answer as Record<string, unknown>)[field];
  };

  const fill = async (field: string): Promise<unknown> => {
    const alreadyFilled =
      Object.keys(draft).length > 0 ? `Já preenchido: ${truncate(JSON.stringify(draft), MAX_DRAFT_LENGTH)}\n` : "";
    const request = `${alreadyFilled}Preencha somente o campo «${field}». ${USE_ALL_MATERIAL}`;
    try {
      return await ask(field, request).catch((error) => {
        if (error instanceof ResponseTruncatedError) return ask(field, `${request}\n${SHORTER}`);
        throw error;
      });
    } catch (error) {
      if (error instanceof IncompleteResponseError) return undefined;
      throw error;
    }
  };

  /** Segunda pergunta sobre a lista. É um extra: se a resposta vier ruim, fica a lista que já existe. */
  const addMissing = async (field: string, items: NamedItem[]): Promise<NamedItem[]> => {
    const names = JSON.stringify(items.map((item) => item.name));
    const request =
      `Compare o material com a lista «${field}» abaixo. Liste somente itens novos, para o que está no material ` +
      `e ainda não aparece na lista. Se nada faltar, repita o último item.\n${names}`;
    const found = await ask(field, request).catch((error) => {
      if (isBadResponse(error)) return [];
      throw error;
    });
    if (!isNamedList(found)) return items;
    const all = [...items];
    const known = new Set(items.map(nameKey));
    for (const item of found) {
      if (known.has(nameKey(item))) continue;
      known.add(nameKey(item));
      all.push(item);
    }
    return all;
  };

  for (const field of Object.keys(shape)) {
    const value = await fill(field);
    if (value === undefined) continue;
    const isKeyList = field === KEY_LISTS[artifact.promptRef] && isNamedList(value);
    draft[field] = isKeyList ? await addMissing(field, value) : value;
  }
  return draft;
}

/** Perfil "compact": respostas menores, que modelos locais pequenos conseguem terminar. */
export const generateByField = generateFrom(draftByField);
