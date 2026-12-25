import * as z from "zod";
import { IncompleteResponseError, ResponseTruncatedError } from "../../../domain/errors.js";
import { type Texts, textsWith } from "../../../prompts/texts.js";
import { askModel, draftOf, generateFrom, truncate } from "./structured.js";
import type { Generation } from "./types.js";

const MAX_DRAFT_LENGTH = 1200;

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

/** Monta o rascunho com uma chamada por campo de topo. Campo que não vier fica ausente, e `repair` o pede de novo. */
class DraftByField {
  private readonly draft: Record<string, unknown> = {};
  private readonly shape: Record<string, z.ZodType>;
  private readonly texts: Texts;

  constructor(
    private readonly header: string,
    private readonly generation: Generation,
  ) {
    this.shape = (generation.artifact.schema as z.ZodObject<Record<string, z.ZodType>>).shape;
    this.texts = textsWith(generation.texts);
  }

  async create(): Promise<unknown> {
    const keyList = KEY_LISTS[this.generation.artifact.promptRef];
    for (const field of Object.keys(this.shape)) {
      const value = await this.fill(field);
      if (value === undefined) continue;
      const isKeyList = field === keyList && isNamedList(value);
      this.draft[field] = isKeyList ? await this.addMissing(field, value) : value;
    }
    return this.draft;
  }

  private async fill(field: string): Promise<unknown> {
    const filled =
      Object.keys(this.draft).length > 0 ? truncate(JSON.stringify(this.draft), MAX_DRAFT_LENGTH) : undefined;
    const request = this.texts.field({ field, filled });
    try {
      return await this.ask(field, request).catch((error) => {
        if (error instanceof ResponseTruncatedError) return this.ask(field, `${request}\n${this.texts.shorter}`);
        throw error;
      });
    } catch (error) {
      if (error instanceof IncompleteResponseError) return undefined;
      throw error;
    }
  }

  /** Segunda pergunta sobre a lista. É um extra: se a resposta vier ruim, fica a lista que já existe. */
  private async addMissing(field: string, items: NamedItem[]): Promise<NamedItem[]> {
    const names = JSON.stringify(items.map((item) => item.name));
    const request = this.texts.missing({ field, names });
    const found = await this.ask(field, request).catch((error) => {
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
  }

  private async ask(field: string, request: string): Promise<unknown> {
    const { artifact, onProgress } = this.generation;
    const answer = await askModel(
      this.generation,
      [
        { role: "system", content: this.header },
        { role: "user", content: request },
      ],
      z.object({ [field]: this.shape[field]! }),
      { name: artifact.name, description: artifact.description, onChunk: onProgress },
    ).catch(draftOf);
    return (answer as Record<string, unknown>)[field];
  }
}

/** Perfil "compact": respostas menores, que modelos locais pequenos conseguem terminar. */
export const generateByField = generateFrom((header, generation) => new DraftByField(header, generation).create());
