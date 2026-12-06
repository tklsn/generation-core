import { EmptyResponseError, IncompleteResponseError, MissingModelError } from "../errors.js";
import { describeToolResultProblem } from "../json.js";
import { epicFinalTool, getPrompt, getToolDefinition, userStoriesFinalTool } from "../prompts/index.js";
import type { Provider } from "../provider.js";
import type {
  AIStatus,
  ArtifactKind,
  ChatMessage,
  DocumentKind,
  Epic,
  FunctionDefinition,
  PipelineState,
  UserStory,
} from "../types.js";
import {
  BDD_STEP,
  type ContextMode,
  DOCUMENT_KINDS,
  DOCUMENT_STEPS,
  EPICS_STEP,
  USER_STORIES_STEP,
} from "./steps.js";

export interface PipelineOptions {
  provider: Provider;
  /** Modelo a usar; se omitido, usa `state.model`. */
  model?: string;
  /** Padrão: "accumulated" (D4). */
  contextMode?: ContextMode;
  /** Retentativas por artefato, além da primeira tentativa. Padrão: 2. */
  maxRetries?: number;
  /** Espera entre tentativas = retryDelayMs × nº da tentativa. Padrão: 1500. */
  retryDelayMs?: number;
  /** Texto parcial (streaming). `epicId` só vem em `userStories` e `bdd`. */
  onProgress?: (kind: ArtifactKind, partial: string, epicId?: string) => void;
  /** Chamado a cada mudança do estado (status, artefato novo). Use para persistir. */
  onChange?: (state: PipelineState) => void;
  /** Chamado a cada tentativa que falha (inclusive as que serão repetidas), com o erro original e a stack. */
  onError?: (info: AttemptError) => void;
}

export interface AttemptError {
  /** Chave em `state.errors` (ex.: "requirementDocument", "bdd:<epicId>"). */
  key: string;
  /** Tentativa que falhou, a partir de 1. */
  attempt: number;
  /** Total de tentativas permitidas. */
  attempts: number;
  /** Haverá nova tentativa. */
  willRetry: boolean;
  error: unknown;
}

export interface CreateStateInput {
  title: string;
  prompt: string;
  language?: string;
  provider?: string;
  model?: string;
  id?: string;
}

export function createState(input: CreateStateInput): PipelineState {
  return {
    id: input.id ?? crypto.randomUUID(),
    title: input.title,
    prompt: input.prompt,
    language: input.language ?? "pt-BR",
    createdAt: new Date().toISOString(),
    provider: input.provider,
    model: input.model,
    documents: {},
    epics: [],
    status: {},
    errors: {},
  };
}

function langInstruction(language: string): string {
  return `Você deve retornar os resultados no seguinte idioma: ${language}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Lê `campo` (lista) de um JSON de tool; erro claro, com trecho da resposta, se não der. */
function parseList<T>(raw: string, field: string): T[] {
  let value: unknown;
  try {
    value = (JSON.parse(raw) as Record<string, unknown> | null)?.[field];
  } catch {
    throw new IncompleteResponseError("JSON inválido", raw);
  }
  if (!Array.isArray(value)) throw new IncompleteResponseError(`campo "${field}" ausente ou não é lista`, raw);
  return value as T[];
}

/** Erro de um passo que já está em SUCCESS é resíduo: o pipeline pula o passo e não o apagaria. */
function pruneStaleErrors(state: PipelineState) {
  for (const key of Object.keys(state.errors)) {
    const [kind, epicId] = key.split(":");
    const epic = epicId ? state.epics.find((e) => e.id === epicId) : undefined;
    const done = epicId ? epic?.status[kind as "bdd" | "userStories"] === "SUCCESS" : (state.status as Record<string, string | undefined>)[key] === "SUCCESS";
    if (done) delete state.errors[key];
  }
}

interface Ctx {
  state: PipelineState;
  opts: PipelineOptions;
  model: string;
  mode: ContextMode;
}

/** Gera um artefato com tool; o `loop` do prompt já está dentro do header (ver prompts/index.ts). */
async function generate(
  ctx: Ctx,
  promptRef: string,
  context: string,
  tool: FunctionDefinition,
  onChunk?: (accumulated: string) => void,
): Promise<string> {
  const header = getPrompt(promptRef, {
    context,
    general_instructions: langInstruction(ctx.state.language),
    lang: ctx.state.language,
  });
  const messages: ChatMessage[] = [
    { role: "system", content: header },
    { role: "user", content: "Execute a tarefa descrita acima." },
  ];
  const data = await ctx.opts.provider.chatWithTool(messages, ctx.model, tool, onChunk);
  if (!data || !data.trim()) throw new EmptyResponseError();
  return data;
}

/** Roda `fn` com até `maxRetries` retentativas; mantém o status e o último erro. */
async function withRetries(
  ctx: Ctx,
  setStatus: (s: AIStatus) => void,
  errorKey: string,
  fn: () => Promise<void>,
): Promise<boolean> {
  const max = ctx.opts.maxRetries ?? 2;
  const delay = ctx.opts.retryDelayMs ?? 1500;
  const changed = () => ctx.opts.onChange?.(ctx.state);

  for (let attempt = 0; attempt <= max; attempt++) {
    if (attempt > 0) await sleep(delay * attempt);
    try {
      setStatus("DOING");
      changed();
      await fn();
      delete ctx.state.errors[errorKey];
      setStatus("SUCCESS");
      changed();
      return true;
    } catch (error) {
      ctx.state.errors[errorKey] = messageOf(error);
      try {
        ctx.opts.onError?.({ key: errorKey, attempt: attempt + 1, attempts: max + 1, willRetry: attempt < max, error });
      } catch {
        // um callback de diagnóstico nunca derruba o pipeline
      }
      if (attempt === max) {
        setStatus("FAILURE");
        changed();
      }
    }
  }
  return false;
}

function joinContext(parts: unknown[]): string {
  return parts
    .map((v) => (Array.isArray(v) ? v.join("\n") : v))
    .filter(Boolean)
    .join("\n\n");
}

async function runDocuments(ctx: Ctx): Promise<boolean> {
  const { state } = ctx;
  for (const step of DOCUMENT_STEPS) {
    if (state.status[step.kind] === "SUCCESS") continue;

    const tool = getToolDefinition(step.promptRef)!;
    const ok = await withRetries(
      ctx,
      (s) => (state.status[step.kind] = s),
      step.kind,
      async () => {
        const inputs = ctx.mode === "accumulated" ? step.accumulated : step.previous;
        const context = joinContext(inputs.map((k) => (k === "prompt" ? state.prompt : state.documents[k])));
        const result = await generate(ctx, step.promptRef, context, tool, (partial) =>
          ctx.opts.onProgress?.(step.kind, partial),
        );
        const problem = describeToolResultProblem(result, tool);
        if (problem) throw new IncompleteResponseError(problem, result);
        state.documents[step.kind] = result;
      },
    );
    if (!ok) return false; // os passos seguintes dependem deste
  }
  return true;
}

async function runEpics(ctx: Ctx): Promise<void> {
  const { state } = ctx;
  if (state.status.epics === "SUCCESS") return;

  await withRetries(
    ctx,
    (s) => (state.status.epics = s),
    "epics",
    async () => {
      const inputs = ctx.mode === "accumulated" ? EPICS_STEP.accumulated : EPICS_STEP.previous;
      const context = joinContext(inputs.map((k) => (k === "prompt" ? state.prompt : state.documents[k])));
      const result = await generate(ctx, EPICS_STEP.promptRef, context, epicFinalTool, (p) =>
        ctx.opts.onProgress?.("epics", p),
      );
      const parsed: { name: string; description: string; features?: string[] }[] = parseList(result, "epics");
      state.epics = parsed.map<Epic>((e) => ({
        id: crypto.randomUUID(),
        name: e.name,
        description: e.description,
        features: e.features ?? [],
        userStories: [],
        status: {},
      }));
    },
  );
}

async function runEpicArtifact(ctx: Ctx, kind: "bdd" | "userStories"): Promise<void> {
  const step = kind === "bdd" ? BDD_STEP : USER_STORIES_STEP;
  const tool = kind === "bdd" ? getToolDefinition(step.promptRef)! : userStoriesFinalTool;

  for (const epic of ctx.state.epics) {
    if (epic.status[kind] === "SUCCESS") continue;

    await withRetries(
      ctx,
      (s) => (epic.status[kind] = s),
      `${kind}:${epic.id}`,
      async () => {
        const inputs = ctx.mode === "accumulated" ? step.accumulated : step.previous;
        const context = joinContext(inputs.map((k) => epic[k]));
        const result = await generate(ctx, step.promptRef, context, tool, (p) =>
          ctx.opts.onProgress?.(kind, p, epic.id),
        );
        if (kind === "bdd") {
          epic.bdd = result;
        } else {
          const stories: Omit<UserStory, "id">[] = parseList(result, "user_stories");
          epic.userStories = stories.map((s) => ({ ...s, id: crypto.randomUUID() }));
        }
      },
    );
  }
}

/**
 * Roda (ou continua) o pipeline: pula o que já está em SUCCESS e tenta de novo o que falhou.
 * Documentos em sequência; se um falhar depois das retentativas, para (status FAILURE + `state.errors`).
 * Com os 5 documentos prontos, gera os épicos e depois BDD e histórias em paralelo.
 * Não lança por falha de artefato; só por erro de uso (ex.: sem modelo).
 */
export async function runPipeline(state: PipelineState, opts: PipelineOptions): Promise<PipelineState> {
  const model = opts.model ?? state.model;
  if (!model) throw new MissingModelError();
  const ctx: Ctx = { state, opts, model, mode: opts.contextMode ?? "accumulated" };
  pruneStaleErrors(state);

  if (!(await runDocuments(ctx))) return state;
  await runEpics(ctx);
  if (state.status.epics !== "SUCCESS") return state;
  await Promise.all([runEpicArtifact(ctx, "bdd"), runEpicArtifact(ctx, "userStories")]);
  return state;
}

/**
 * Refaz um artefato (e só o que depende dele), reaproveitando o que veio antes.
 * Regra de invalidação:
 * - documento X: apaga X e os documentos seguintes, e os épicos (com histórias e BDD);
 * - `epics`: apaga os épicos (com histórias e BDD);
 * - `userStories` ou `bdd`: refaz só esse artefato, no épico `epicId` ou em todos.
 * Use outro `provider` em `opts` para trocar de provedor na retentativa.
 */
export async function retryArtifact(
  state: PipelineState,
  opts: PipelineOptions,
  kind: ArtifactKind,
  epicId?: string,
): Promise<PipelineState> {
  if (kind === "userStories" || kind === "bdd") {
    for (const epic of state.epics) {
      if (epicId && epic.id !== epicId) continue;
      epic.status[kind] = "PENDING";
      if (kind === "bdd") delete epic.bdd;
      else epic.userStories = [];
    }
  } else {
    if (kind !== "epics") {
      const from = DOCUMENT_KINDS.indexOf(kind as DocumentKind);
      for (const k of DOCUMENT_KINDS.slice(from)) {
        state.status[k] = "PENDING";
        delete state.documents[k];
      }
    }
    state.status.epics = "PENDING";
    state.epics = [];
  }
  opts.onChange?.(state);
  return runPipeline(state, opts);
}
