import { z } from "zod";
import { PROMPTS_VERSION } from "../prompts/index.js";
import { DOCUMENT_KINDS } from "../domain/generation/steps.js";
import type { DocumentKind, Documents, Epic, PipelineState } from "../domain/generation/types.js";
import {
  type Bdd,
  BddSchema,
  ExpandedPromptSchema,
  ProjectArchitectureSchema,
  ProjectPlanSchema,
  ProjectScopeSchema,
  RequirementDocumentSchema,
} from "../domain/generation/schemas.js";
import { DecisionSupportSchema, type DecisionSupport, type ProjectApp } from "../domain/support.js";
import {
  CURRENT_SCHEMA_VERSION,
  type ExportV2,
  ExportV1Schema,
  ExportV2Schema,
  type ExportV3,
  ExportV3Schema,
  SUPPORTED_SCHEMA_VERSIONS,
} from "./schema.js";

export * from "./schema.js";

const SCHEMA_OF: Record<DocumentKind, z.ZodType> = {
  expandedPrompt: ExpandedPromptSchema,
  requirementDocument: RequirementDocumentSchema,
  projectPlan: ProjectPlanSchema,
  projectScope: ProjectScopeSchema,
  projectArchitecture: ProjectArchitectureSchema,
};

function parseJson(text: string, message: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidExportError(message);
  }
}

function validate<T extends z.ZodType>(schema: T, value: unknown, message: string): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InvalidExportError(`${message}:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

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
  const content = parseJson(json, `O documento "${kind}" não é um JSON válido.`);
  return validate(SCHEMA_OF[kind], content, `O documento "${kind}" não tem o formato esperado`) as NonNullable<
    PipelineState["documents"][K]
  >;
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
  const hasContent = (kind: string) => state.documents[kind as DocumentKind] !== undefined;

  const artifacts = DOCUMENT_KINDS.filter(hasContent).map(
    (kind) =>
      ({
        kind,
        content: state.documents[kind],
        status: state.status[kind] ?? "SUCCESS",
      }) as ExportV3["artifacts"][number],
  );
  // O status de um documento com conteúdo já vai no artefato; aqui fica só o dos demais.
  const status = Object.fromEntries(Object.entries(state.status).filter(([kind, value]) => value && !hasContent(kind)));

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
  return validate(schema, json, "Arquivo de exportação inválido");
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
  return parseExport(BddSchema, parseJson(json, "O BDD de um épico não é um JSON válido."));
}

const SUPPORT_ID_KEYS = new Set(["id", "optionId", "criterionId", "chosenOptionId", "decisionId"]);

/** Troca os ids do apoio à decisão; o mesmo id antigo vira sempre o mesmo novo, o que mantém as referências. */
function withNewIds(support: DecisionSupport): DecisionSupport {
  const newIds = new Map<string, string>();
  const newIdFor = (oldId: string) => {
    const newId = newIds.get(oldId) ?? crypto.randomUUID();
    newIds.set(oldId, newId);
    return newId;
  };
  return JSON.parse(JSON.stringify(support), (key, value) =>
    SUPPORT_ID_KEYS.has(key) && typeof value === "string" ? newIdFor(value) : value,
  ) as DecisionSupport;
}

const stripUndefined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function readExport(json: unknown): ExportV3 {
  if (typeof json !== "object" || json === null || !("schemaVersion" in json)) {
    throw new InvalidExportError("Arquivo de exportação inválido: falta o campo `schemaVersion`.");
  }
  switch (json.schemaVersion) {
    case 1:
      return { ...upgradeV1(json), schemaVersion: 3 };
    case 2:
      return { ...parseExport(ExportV2Schema, json), schemaVersion: 3 };
    case 3:
      return parseExport(ExportV3Schema, json);
    default:
      throw new UnsupportedSchemaVersionError(json.schemaVersion);
  }
}

export function importProject(json: unknown, opts: ImportOptions = {}): PipelineState {
  const data = readExport(typeof json === "string" ? parseJson(json, "O arquivo não é um JSON válido.") : json);

  const keep = opts.preserveIds === true;
  const withId = <T extends { id: string }>({ id, ...rest }: T) => ({
    ...(keep ? { id } : { id: crypto.randomUUID(), originalId: id }),
    ...rest,
  });

  const documents: Record<string, unknown> = {};
  const status: PipelineState["status"] = { ...(data.status as PipelineState["status"]) };
  for (const a of data.artifacts) {
    documents[a.kind] = a.content;
    status[a.kind] = a.status;
  }

  const epics = data.epics.map<Epic>(({ priorities, userStories, ...epic }) =>
    stripUndefined({
      ...withId(epic),
      priorities,
      userStories: userStories.map((story) => stripUndefined(withId(story))),
    }),
  );

  return stripUndefined({
    ...withId(data.project),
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
