import { z } from "zod";
import { PROMPTS_VERSION } from "../prompts/index.js";
import { DOCUMENT_KINDS } from "../domain/generation/steps.js";
import type { DocumentKind, Documents, Epic, PipelineState } from "../domain/generation/types.js";
import { OUTPUTS, type Bdd } from "../domain/generation/schemas.js";
import { DecisionSupportSchema, type DecisionSupport, type ProjectApp } from "../domain/support.js";
import {
  CURRENT_SCHEMA_VERSION,
  ExportV1Schema,
  ExportV2Schema,
  ExportV3Schema,
  SUPPORTED_SCHEMA_VERSIONS,
  type ExportV1,
  type ExportV2,
  type ExportV3,
} from "./schema.js";

export { CURRENT_SCHEMA_VERSION, ExportV1Schema, ExportV2Schema, ExportV3Schema, SUPPORTED_SCHEMA_VERSIONS };
export type { ExportV1, ExportV2, ExportV3 };

const SCHEMA_OF: Record<DocumentKind, (typeof OUTPUTS)[keyof typeof OUTPUTS]["schema"]> = {
  expandedPrompt: OUTPUTS["sofia:starter:expand-prompt"].schema,
  requirementDocument: OUTPUTS["sofia:starter:requirement-document"].schema,
  projectPlan: OUTPUTS["sofia:starter:project-plan"].schema,
  projectScope: OUTPUTS["sofia:starter:project-scope"].schema,
  projectArchitecture: OUTPUTS["sofia:starter:project-architecture"].schema,
};

/** Vários documentos de uma vez (ex.: as colunas de um projeto guardado em string); ignora os ausentes. */
export function parseDocuments(texts: Partial<Record<DocumentKind, string | undefined>>): Documents {
  const documents: Record<string, unknown> = {};
  for (const kind of DOCUMENT_KINDS) {
    const text = texts[kind];
    if (text) documents[kind] = parseDocument(kind, text);
  }
  return documents as Documents;
}

/**
 * Lê o JSON (string) de um documento guardado por versões antigas (0.1.x, export v1) e devolve o objeto
 * tipado. Lança `InvalidExportError` se o texto não bate com o formato do documento.
 */
export function parseDocument<K extends DocumentKind>(
  kind: K,
  json: string,
): NonNullable<PipelineState["documents"][K]> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new InvalidExportError(`O documento "${kind}" não é um JSON válido.`);
  }
  const parsed = SCHEMA_OF[kind].safeParse(raw);
  if (!parsed.success)
    throw new InvalidExportError(`O documento "${kind}" não tem o formato esperado:\n${z.prettifyError(parsed.error)}`);
  return parsed.data as NonNullable<PipelineState["documents"][K]>;
}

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
 * `app` é quem exporta; fica em `source`, para quem importa saber de onde o projeto veio.
 */
export function exportProject(state: PipelineState, app?: ProjectApp): ExportV3 {
  const artifacts = DOCUMENT_KINDS.flatMap((kind) => {
    const content = state.documents[kind];
    return content === undefined
      ? []
      : [{ kind, content, status: state.status[kind] ?? "SUCCESS" } as ExportV3["artifacts"][number]];
  });

  const status: Record<string, ExportV3["artifacts"][number]["status"]> = {};
  for (const [k, v] of Object.entries(state.status)) {
    if (v && (k === "epics" || state.documents[k as DocumentKind] === undefined)) status[k] = v;
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    source: app && { app, projectId: state.id },
    project: {
      id: state.id,
      title: state.title,
      prompt: state.prompt,
      language: state.language,
      createdAt: state.createdAt,
    },
    generation: {
      provider: state.provider,
      model: state.model,
      promptsVersion: PROMPTS_VERSION,
      usage: state.usage && { ...state.usage },
    },
    status,
    artifacts,
    epics: state.epics.map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description,
      features: [...e.features],
      bdd: e.bdd,
      status: { ...e.status },
      priorities: e.priorities && structuredClone(e.priorities),
      userStories: e.userStories.map((s) => ({
        id: s.id,
        title: s.title,
        description: s.description,
        acceptanceCriteria: s.acceptanceCriteria,
        subtasks: s.subtasks ? [...s.subtasks] : undefined,
        priority: s.priority,
        progress: s.progress,
      })),
    })),
    // O schema é strict: um campo fora do formato para aqui, não no arquivo.
    support: state.support && DecisionSupportSchema.parse(state.support),
  };
}

export interface ImportOptions {
  /** Mantém os ids do arquivo. Padrão (D3): gera ids novos e guarda o antigo em `originalId`. */
  preserveIds?: boolean;
}

function parseExport<T extends z.ZodType>(schema: T, json: unknown): z.infer<T> {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new InvalidExportError(`Arquivo de exportação inválido:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** v1 guardava documentos e BDD como string JSON; vira objeto tipado (ou erro claro se não bater). */
function upgradeV1(json: unknown): ExportV2 {
  const v1 = parseExport(ExportV1Schema, json);
  return {
    ...v1,
    schemaVersion: 2,
    artifacts: v1.artifacts.map(
      (a) => ({ ...a, content: parseDocument(a.kind, a.content) }) as ExportV2["artifacts"][number],
    ),
    epics: v1.epics.map((e) => ({ ...e, bdd: e.bdd === undefined ? undefined : parseBdd(e.bdd) })),
  };
}

function parseBdd(json: string): Bdd {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new InvalidExportError("O BDD de um épico não é um JSON válido.");
  }
  return parseExport(OUTPUTS["sofia:starter:map-bdd"].schema, raw);
}

/** Troca os ids do apoio à decisão e as referências entre eles. */
function withNewIds(support: DecisionSupport): DecisionSupport {
  const ids = new Map<string, string>();
  const rename = (id: string) => ids.get(id) ?? ids.set(id, crypto.randomUUID()).get(id)!;
  const ID_KEYS = new Set(["id", "optionId", "criterionId", "chosenOptionId", "decisionId"]);
  return JSON.parse(JSON.stringify(support), (key, value) =>
    ID_KEYS.has(key) && typeof value === "string" ? rename(value) : value,
  ) as DecisionSupport;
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

  const data: ExportV3 =
    version === 3
      ? parseExport(ExportV3Schema, json)
      : { ...(version === 1 ? upgradeV1(json) : parseExport(ExportV2Schema, json)), schemaVersion: 3 };

  const keep = opts.preserveIds === true;
  const newId = () => crypto.randomUUID();
  const ids = <T extends { id: string }>(x: T): { id: string; originalId?: string } =>
    keep ? { id: x.id } : { id: newId(), originalId: x.id };

  const documents: Record<string, unknown> = {};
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
    ...(e.priorities ? { priorities: e.priorities } : {}),
    userStories: e.userStories.map((s) =>
      stripUndefined({
        ...ids(s),
        title: s.title,
        description: s.description,
        acceptanceCriteria: s.acceptanceCriteria,
        subtasks: s.subtasks,
        priority: s.priority,
        progress: s.progress,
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
    usage: data.generation.usage,
    documents: documents as PipelineState["documents"],
    epics,
    support: data.support && (keep ? data.support : withNewIds(data.support)),
    source: data.source,
    status,
    errors: {},
  });
}
