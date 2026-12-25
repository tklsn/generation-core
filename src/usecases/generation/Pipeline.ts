import { type IncompleteResponseError, MissingModelError } from "../../domain/errors.js";
import { transition, type StepEvent } from "../../domain/generation/machine.js";
import { type ContextMode, DOCUMENT_KINDS, listSteps, type Step, stepKey } from "../../domain/generation/steps.js";
import type { ArtifactKind, DocumentKind, PipelineState } from "../../domain/generation/types.js";
import type { PromptCatalog } from "../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../ports/generation/Provider.js";
import {
  addUsage,
  DEFAULT_MAX_RETRIES,
  DEFAULT_RETRY_DELAY_MS,
  feedbackOf,
  isRetryable,
  safely,
  sleep,
} from "./attempts.js";
import { generateCompact } from "./generators/compact/index.js";
import { generateStructured } from "./generators/structured.js";

export interface PipelineOptions {
  provider: Provider;
  /** Modelo a usar; se omitido, usa `state.model`. */
  model?: string;
  /** Padrão: "accumulated" (D4). Não se aplica ao perfil "compact". */
  contextMode?: ContextMode;
  /**
   * Texto somado ao fim do contexto de todos os passos (ex.: decisões e premissas registradas pelo usuário).
   * Vai como está: quem chama escreve o enquadramento. Não é salvo no estado. Não se aplica ao perfil "compact".
   */
  extraContext?: string;
  /**
   * Prompts do app, procurados antes dos v1 do pacote (ex.: um catálogo guardado no servidor do app).
   * Não se aplica ao perfil "compact", que não usa prompts.
   */
  prompts?: PromptCatalog;
  /**
   * "compact" é para modelos minúsculos (ex.: granite 350M): perguntas curtas em texto puro, com exemplo,
   * e o objeto montado em código. Usa só `provider.chat`. Padrão: "default" (saída estruturada).
   */
  profile?: "default" | "compact";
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
  attempts: number;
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

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const isDone = (step: Step) => step.statuses[step.kind] === "SUCCESS";

function resetEpicArtifact(state: PipelineState, kind: "userStories" | "bdd", epicId?: string) {
  for (const epic of state.epics) {
    if (epicId && epic.id !== epicId) continue;
    epic.status[kind] = transition(epic.status[kind], "RESET");
    if (kind === "bdd") delete epic.bdd;
    else epic.userStories = [];
  }
}

function resetDocumentsFrom(state: PipelineState, first: DocumentKind) {
  for (const kind of DOCUMENT_KINDS.slice(DOCUMENT_KINDS.indexOf(first))) {
    state.status[kind] = transition(state.status[kind], "RESET");
    delete state.documents[kind];
  }
}

function resetEpics(state: PipelineState) {
  state.status.epics = transition(state.status.epics, "RESET");
  state.epics = [];
}

class Pipeline {
  constructor(private readonly options: PipelineOptions) {}

  async run(state: PipelineState): Promise<PipelineState> {
    const model = this.options.model ?? state.model;
    if (!model) throw new MissingModelError();

    // Erro de um passo já em SUCCESS é resíduo.
    for (const step of listSteps(state)) {
      if (isDone(step)) delete state.errors[stepKey(step)];
    }

    const tried = new Set<string>();
    for (;;) {
      // A lista é refeita a cada volta: os passos por épico nascem durante a execução.
      const step = listSteps(state).find((s) => !isDone(s) && !tried.has(stepKey(s)));
      if (!step) return state;
      tried.add(stepKey(step));
      const succeeded = await this.execute(state, step, model);
      if (!succeeded && !step.epicId) return state;
    }
  }

  async retry(state: PipelineState, kind: ArtifactKind, epicId?: string): Promise<PipelineState> {
    if (kind === "userStories" || kind === "bdd") resetEpicArtifact(state, kind, epicId);
    else {
      if (kind !== "epics") resetDocumentsFrom(state, kind);
      resetEpics(state);
    }
    this.options.onChange?.(state);
    return this.run(state);
  }

  /** Um passo com até `maxRetries` retentativas. `onChange` fica fora do `try`: falha ao salvar não refaz a geração. */
  private async execute(state: PipelineState, step: Step, model: string): Promise<boolean> {
    const maxRetries = this.options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const retryDelayMs = this.options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
    const key = stepKey(step);
    const send = (event: StepEvent) => {
      step.statuses[step.kind] = transition(step.statuses[step.kind], event);
      this.options.onChange?.(state);
    };

    let feedback: IncompleteResponseError | undefined;
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0) await sleep(retryDelayMs * attempt);
      send("START");
      try {
        step.save(await this.generate(state, step, model, feedback));
      } catch (error) {
        feedback = feedbackOf(error);
        state.errors[key] = messageOf(error);
        const willRetry = attempt < maxRetries && isRetryable(error);
        safely("onError", { projectId: state.id }, () =>
          this.options.onError?.({ key, attempt: attempt + 1, attempts: maxRetries + 1, willRetry, error }),
        );
        if (willRetry) continue;
        send("FAIL");
        return false;
      }
      delete state.errors[key];
      send("SUCCEED");
      return true;
    }
  }

  private generate(state: PipelineState, step: Step, model: string, feedback?: IncompleteResponseError) {
    const generate = this.options.profile === "compact" ? generateCompact : generateStructured;
    const extra = this.options.extraContext?.trim();
    return generate({
      state,
      step: extra ? { ...step, context: (mode) => [step.context(mode), extra].filter(Boolean).join("\n\n") } : step,
      model,
      feedback,
      provider: this.options.provider,
      contextMode: this.options.contextMode,
      prompts: this.options.prompts,
      onUsage: (usage) => {
        state.usage = addUsage(state.usage, usage);
      },
      onProgress: (partial) =>
        safely("onProgress", { projectId: state.id }, () => this.options.onProgress?.(step.kind, partial, step.epicId)),
    });
  }
}

/**
 * Roda (ou continua) o pipeline: pula o que já está em SUCCESS e tenta de novo o que falhou.
 * Se um documento ou os épicos falharem, para (status FAILURE + `state.errors`).
 * Não lança por falha de artefato; só por erro de uso (ex.: sem modelo) ou se `onChange` lançar.
 */
export function runPipeline(state: PipelineState, opts: PipelineOptions): Promise<PipelineState> {
  return new Pipeline(opts).run(state);
}

/**
 * Refaz um artefato (e só o que depende dele), reaproveitando o que veio antes.
 * Regra de invalidação:
 * - documento X: apaga X e os documentos seguintes, e os épicos (com histórias e BDD);
 * - `epics`: apaga os épicos (com histórias e BDD);
 * - `userStories` ou `bdd`: refaz só esse artefato, no épico `epicId` ou em todos.
 * Use outro `provider` em `opts` para trocar de provedor na retentativa.
 */
export function retryArtifact(
  state: PipelineState,
  opts: PipelineOptions,
  kind: ArtifactKind,
  epicId?: string,
): Promise<PipelineState> {
  return new Pipeline(opts).retry(state, kind, epicId);
}
