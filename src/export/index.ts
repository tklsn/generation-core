import { z } from "zod";
import { PROMPTS_VERSION } from "../prompts/index.js";
import { DOCUMENT_KINDS } from "../pipeline/steps.js";
import type { DocumentKind, Epic, PipelineState } from "../types.js";
import { CURRENT_SCHEMA_VERSION, ExportV1Schema, SUPPORTED_SCHEMA_VERSIONS, type ExportV1 } from "./schema.js";

export { CURRENT_SCHEMA_VERSION, ExportV1Schema, SUPPORTED_SCHEMA_VERSIONS };
export type { ExportV1 };

export class UnsupportedSchemaVersionError extends Error {
  constructor(readonly version: unknown) {
    super(
      `Versão de exportação ${JSON.stringify(version)} não suportada; suportadas: ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}. ` +
        "Atualize o aplicativo ou exporte o projeto de novo.",
    );
    this.name = "UnsupportedSchemaVersionError";
  }
}

export class InvalidExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidExportError";
  }
}

/**
 * Gera o JSON de exportação. Os campos são copiados um a um (nunca `...state`),
 * então nada fora do schema, como chaves de API, vai para o arquivo.
 */
export function exportProject(state: PipelineState): ExportV1 {
  const artifacts = DOCUMENT_KINDS.flatMap((kind) => {
    const content = state.documents[kind];
    return content === undefined ? [] : [{ kind, content, status: state.status[kind] ?? "SUCCESS" }];
  });

  const status: Record<string, ExportV1["artifacts"][number]["status"]> = {};
  for (const [k, v] of Object.entries(state.status)) {
    if (v && (k === "epics" || state.documents[k as DocumentKind] === undefined)) status[k] = v;
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    project: {
      id: state.id,
      title: state.title,
      prompt: state.prompt,
      language: state.language,
      createdAt: state.createdAt,
    },
    generation: { provider: state.provider, model: state.model, promptsVersion: PROMPTS_VERSION },
    status,
    artifacts,
    epics: state.epics.map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description,
      features: [...e.features],
      bdd: e.bdd,
      status: { ...e.status },
      userStories: e.userStories.map((s) => ({
        id: s.id,
        title: s.title,
        description: s.description,
        acceptanceCriteria: s.acceptanceCriteria,
        subtasks: s.subtasks ? [...s.subtasks] : undefined,
      })),
    })),
  };
}

export interface ImportOptions {
  /** Mantém os ids do arquivo. Padrão (D3): gera ids novos e guarda o antigo em `originalId`. */
  preserveIds?: boolean;
}

const stripUndefined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * Lê um export. Primeiro confere só `schemaVersion` (erro claro para versões
 * desconhecidas), depois valida o resto com zod.
 */
export function importProject(json: unknown, opts: ImportOptions = {}): PipelineState {
  if (typeof json === "string") {
    try {
      json = JSON.parse(json);
    } catch {
      throw new InvalidExportError("O arquivo não é um JSON válido.");
    }
  }
  if (typeof json !== "object" || json === null || !("schemaVersion" in json)) {
    throw new InvalidExportError("Arquivo de exportação inválido: falta o campo `schemaVersion`.");
  }
  const version = (json as { schemaVersion: unknown }).schemaVersion;
  if (!(SUPPORTED_SCHEMA_VERSIONS as readonly unknown[]).includes(version)) {
    throw new UnsupportedSchemaVersionError(version);
  }

  const parsed = ExportV1Schema.safeParse(json);
  if (!parsed.success) {
    throw new InvalidExportError(`Arquivo de exportação inválido:\n${z.prettifyError(parsed.error)}`);
  }
  const data = parsed.data;

  const keep = opts.preserveIds === true;
  const newId = () => crypto.randomUUID();
  const ids = <T extends { id: string }>(x: T): { id: string; originalId?: string } =>
    keep ? { id: x.id } : { id: newId(), originalId: x.id };

  const documents: PipelineState["documents"] = {};
  const status: PipelineState["status"] = { ...(data.status as PipelineState["status"]) };
  for (const a of data.artifacts) {
    documents[a.kind] = a.content;
    status[a.kind] = a.status;
  }

  const epics = data.epics.map<Epic>((e) => ({
    ...ids(e),
    name: e.name,
    description: e.description,
    features: e.features,
    ...(e.bdd !== undefined ? { bdd: e.bdd } : {}),
    status: e.status,
    userStories: e.userStories.map((s) =>
      stripUndefined({
        ...ids(s),
        title: s.title,
        description: s.description,
        acceptanceCriteria: s.acceptanceCriteria,
        subtasks: s.subtasks,
      }),
    ),
  }));

  return stripUndefined({
    ...ids(data.project),
    title: data.project.title,
    prompt: data.project.prompt,
    language: data.project.language,
    createdAt: data.project.createdAt,
    provider: data.generation.provider,
    model: data.generation.model,
    documents,
    epics,
    status,
    errors: {},
  });
}
