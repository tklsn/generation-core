import { IncompleteResponseError, MissingModelError } from "../../domain/errors.js";
import { transition, type StepEvent } from "../../domain/generation/machine.js";
import { type ContextMode, DOCUMENT_KINDS, listSteps, type Step, stepKey } from "../../domain/generation/steps.js";
import type { ArtifactKind, DocumentKind, PipelineState, Usage } from "../../domain/generation/types.js";
import type { PromptCatalog } from "../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../ports/generation/Provider.js";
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Erro de pedido (4xx) ou marcado pelo provedor como definitivo não muda se repetir. */
export function isRetryable(error: unknown): boolean {
  const { status, retryable } = (error ?? {}) as { status?: unknown; retryable?: unknown };
  if (retryable === false) return false;
  if (typeof status !== "number") return true;
  return status === 408 || status === 429 || status >= 500;
}

class Pipeline {
  constructor(private readonly options: PipelineOptions) {}

  async run(state: PipelineState): Promise<PipelineState> {
    const model = this.options.model ?? state.model;
    if (!model) throw new MissingModelError();

    // Erro de um passo já em SUCCESS é resíduo.
    for (const step of listSteps(state)) {
      if (step.statuses[step.kind] === "SUCCESS") delete state.errors[stepKey(step)];
    }

    const tried = new Set<string>();
    for (;;) {
      // A lista é refeita a cada volta: os passos por épico nascem durante a execução.
      const step = listSteps(state).find((s) => s.statuses[s.kind] !== "SUCCESS" && !tried.has(stepKey(s)));
      if (!step) return state;
      tried.add(stepKey(step));
      if (!(await this.execute(state, step, model)) && !step.epicId) return state;
    }
  }

  async retry(state: PipelineState, kind: ArtifactKind, epicId?: string): Promise<PipelineState> {
    if (kind === "userStories" || kind === "bdd") {
      for (const epic of state.epics) {
        if (epicId && epic.id !== epicId) continue;
        epic.status[kind] = transition(epic.status[kind], "RESET");
        if (kind === "bdd") delete epic.bdd;
        else epic.userStories = [];
      }
    } else {
      if (kind !== "epics") {
        for (const k of DOCUMENT_KINDS.slice(DOCUMENT_KINDS.indexOf(kind as DocumentKind))) {
          state.status[k] = transition(state.status[k], "RESET");
          delete state.documents[k];
        }
      }
      state.status.epics = transition(state.status.epics, "RESET");
      state.epics = [];
    }
    this.options.onChange?.(state);
    return this.run(state);
  }

  /** Um passo com até `maxRetries` retentativas. `onChange` fica fora do `try`: falha ao salvar não refaz a geração. */
  private async execute(state: PipelineState, step: Step, model: string): Promise<boolean> {
    const max = this.options.maxRetries ?? 2;
    const delay = this.options.retryDelayMs ?? 1500;
    const key = stepKey(step);
    const send = (event: StepEvent) => {
      step.statuses[step.kind] = transition(step.statuses[step.kind], event);
      this.options.onChange?.(state);
    };

    let feedback: IncompleteResponseError | undefined;
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0) await sleep(delay * attempt);
      send("START");
      try {
        step.save(await this.generate(state, step, model, feedback));
      } catch (error) {
        // Resposta ruim volta ao modelo com o motivo; senão a retentativa repete o mesmo pedido.
        feedback = error instanceof IncompleteResponseError && error.snippet ? error : undefined;
        state.errors[key] = messageOf(error);
        const willRetry = attempt < max && isRetryable(error);
        this.notify(state, "onError", () =>
          this.options.onError?.({ key, attempt: attempt + 1, attempts: max + 1, willRetry, error }),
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
      onUsage: this.count(state),
      onProgress: (partial) =>
        this.notify(state, "onProgress", () => this.options.onProgress?.(step.kind, partial, step.epicId)),
    });
  }

  /** Soma os tokens no estado; o próximo `onChange` entrega o total para ser salvo. */
  private count(state: PipelineState) {
    return ({ inputTokens, outputTokens }: Usage) => {
      state.usage = {
        inputTokens: (state.usage?.inputTokens ?? 0) + inputTokens,
        outputTokens: (state.usage?.outputTokens ?? 0) + outputTokens,
      };
    };
  }

  /** Callback de diagnóstico ou de progresso que lança não derruba o pipeline, mas o erro aparece. */
  private notify(state: PipelineState, name: string, callback: () => void) {
    try {
      callback();
    } catch (error) {
      console.error(`[generation-core] ${name} falhou`, { projectId: state.id }, error);
    }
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
