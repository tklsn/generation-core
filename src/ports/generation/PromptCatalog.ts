import type { PromptLocale } from "../../domain/generation/types.js";

/** Texto de um prompt: `%{nome}%` é trocado pelos parâmetros; `loop`, se houver, vem depois do `header`. */
export interface PromptTemplate {
  header: string;
  loop?: string[];
}

/**
 * De onde vêm os prompts. O pacote traz o v1 (`v1Catalog`); um app pode passar o próprio catálogo,
 * guardado fora do pacote (ex.: no servidor), para trocar prompts existentes ou registrar novos.
 * O mesmo formato do `PromptCatalog` do Sofia, mais `version`.
 */
export interface PromptCatalog {
  /** Versão dos prompts deste catálogo, para o app registrar o que gerou cada artefato. */
  version?: string;
  /** O prompt da chave, ou `undefined` para cair no catálogo seguinte (no fim, o v1 do pacote). */
  get: (key: string, locale?: PromptLocale) => PromptTemplate | undefined;
}
