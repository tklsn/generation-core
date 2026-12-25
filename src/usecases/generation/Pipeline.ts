import { type IncompleteResponseError, MissingModelError } from "../../domain/errors.js";
import { transition, type StepEvent } from "../../domain/generation/machine.js";
import { type ContextMode, joinContext, listSteps, type Step, stepKey } from "../../domain/generation/steps.js";
import type { ArtifactKind, PipelineState } from "../../domain/generation/types.js";
import type { PromptCatalog } from "../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { UseCase } from "../UseCase.js";
import { addUsage, attemptUntilDone, type RetryOptions, safely } from "./attempts.js";
import { generateByField } from "./generators/compact.js";
import { generateStructured } from "./generators/structured.js";
import { resetDocumentsFrom, resetEpicArtifact, resetEpics } from "./state.js";

export interface PipelineOptions extends RetryOptions {
  provider: Provider;
  /** Modelo a usar; se omitido, usa `state.model`. */
  model?: string;
  /** Padrão: "accumulated" (D4); no perfil "compact", "previous". */
  contextMode?: ContextMode;
  /**
   * Texto somado ao fim do contexto de todos os passos (ex.: decisões e premissas registradas pelo usuário).
   * Vai como está: quem chama escreve o enquadramento. Não é salvo no estado.
   */
  extraContext?: string;
  /** Prompts do app, procurados antes dos v1 do pacote (ex.: um catálogo guardado no servidor do app). */
  prompts?: PromptCatalog;
  /**
   * "compact" é para modelos locais pequenos: gera cada artefato campo a campo, com os mesmos prompts.
   * Padrão: "default" (o artefato inteiro em uma chamada).
   */
  profile?: "default" | "compact";
  /**
   * Quantos passos de épico (BDD e histórias) rodam ao mesmo tempo. Padrão: 1. Os documentos e a lista de
   * épicos são sempre em série, porque cada um usa o anterior. Servidor local costuma atender um pedido por vez.
   */
  concurrency?: number;
  /** Texto parcial (streaming). `epicId` só vem em `userStories` e `bdd`. */
  onProgress?: (kind: ArtifactKind, partial: string, epicId?: string) => void;
  /** Chamado a cada mudança do estado (status, artefato novo). Use para persistir. */
  onChange?: (state: PipelineState) => void;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const isDone = (step: Step) => step.statuses[step.kind] === "SUCCESS";

class RunPipeline extends UseCase<PipelineState, PipelineState> {
  private readonly contextMode: ContextMode;

  constructor(private readonly options: PipelineOptions) {
    super();
    // Todos os artefatos anteriores juntos enchem o contexto de um modelo local.
    this.contextMode = options.contextMode ?? (options.profile === "compact" ? "previous" : "accumulated");
  }

  async execute(state: PipelineState): Promise<PipelineState> {
    const model = this.options.model ?? state.model;
    if (!model) throw new MissingModelError();
    const { concurrency = 1, signal } = this.options;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError("`concurrency` deve ser um número inteiro a partir de 1.");
    }

    // Erro de um passo já em SUCCESS é resíduo.
    for (const step of listSteps(state)) {
      if (isDone(step)) delete state.errors[stepKey(step)];
    }

    const tried = new Set<string>();
    // A lista é refeita a cada busca: os passos por épico nascem durante a execução.
    const takeNext = (scope: "project" | "epic") => {
      const step = listSteps(state).find(
        (s) => (s.epicId ? "epic" : "project") === scope && !isDone(s) && !tried.has(stepKey(s)),
      );
      if (step) tried.add(stepKey(step));
      return step;
    };

    if (signal?.aborted) return state;
    for (let step = takeNext("project"); step; step = takeNext("project")) {
      if (!(await this.runStep(state, step, model))) return state;
    }
    await this.runEpicSteps(state, model, concurrency, () => takeNext("epic"));
    return state;
  }

  /** Até `concurrency` passos por vez. Falha em um épico não atrapalha os outros. */
  private async runEpicSteps(
    state: PipelineState,
    model: string,
    concurrency: number,
    takeNext: () => Step | undefined,
  ) {
    const bddRuns = new Map<string, Promise<boolean>>();
    let failed = false;
    const stopped = () => failed || this.options.signal?.aborted;

    const worker = async () => {
      for (let step = takeNext(); step && !stopped(); step = takeNext()) {
        if (step.kind === "userStories") {
          const hasBdd = (await bddRuns.get(step.epicId!)) !== false;
          // Histórias que usam o BDD como contexto ficam para a próxima execução, junto com ele.
          if (stopped() || (!hasBdd && this.contextMode === "accumulated")) continue;
        }
        const run = this.runStep(state, step, model);
        if (step.kind === "bdd") bddRuns.set(step.epicId!, run);
        await run;
      }
    };

    const workers = Array.from({ length: concurrency }, () =>
      worker().catch((error: unknown) => {
        failed = true;
        throw error;
      }),
    );
    // Espera todos antes de lançar: nada continua mexendo no estado depois que a chamada termina.
    const results = await Promise.allSettled(workers);
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }

  /** Um passo, com retentativas. `onChange` nunca roda dentro da tentativa: falha ao salvar não refaz a geração. */
  private async runStep(state: PipelineState, step: Step, model: string): Promise<boolean> {
    const { maxRetries, retryDelayMs, onError, onChange, signal } = this.options;
    const key = stepKey(step);
    const send = (event: StepEvent) => {
      step.statuses[step.kind] = transition(step.statuses[step.kind], event);
      onChange?.(state);
    };

    const { ok } = await attemptUntilDone({
      key,
      logContext: { projectId: state.id },
      maxRetries,
      retryDelayMs,
      beforeEach: () => send("START"),
      run: async (feedback) => step.save(await this.generate(state, step, model, feedback)),
      onFailure: (error) => {
        state.errors[key] = messageOf(error);
      },
      onError,
      signal,
    });

    const cancelled = !ok && signal?.aborted;
    if (ok || cancelled) delete state.errors[key];
    if (ok) send("SUCCEED");
    else send(cancelled ? "RESET" : "FAIL");
    return ok;
  }

  private generate(state: PipelineState, step: Step, model: string, feedback?: IncompleteResponseError) {
    const { profile, extraContext, provider, prompts, onProgress, signal } = this.options;
    const generate = profile === "compact" ? generateByField : generateStructured;
    return generate({
      artifact: step,
      context: joinContext([step.context(this.contextMode), extraContext?.trim()]),
      language: state.language,
      model,
      feedback,
      provider,
      prompts,
      signal,
      onUsage: (usage) => {
        state.usage = addUsage(state.usage, usage);
      },
      onProgress: (partial) =>
        safely("onProgress", { projectId: state.id }, () => onProgress?.(step.kind, partial, step.epicId)),
    });
  }
}

interface RetryInput {
  state: PipelineState;
  kind: ArtifactKind;
  /** Só para `userStories` e `bdd`; se omitido, todos os épicos. */
  epicId?: string;
}

class RetryArtifact extends UseCase<RetryInput, PipelineState> {
  constructor(private readonly options: PipelineOptions) {
    super();
  }

  async execute({ state, kind, epicId }: RetryInput): Promise<PipelineState> {
    if (kind === "userStories" || kind === "bdd") resetEpicArtifact(state, kind, epicId);
    else {
      if (kind !== "epics") resetDocumentsFrom(state, kind);
      resetEpics(state);
    }
    this.options.onChange?.(state);
    return new RunPipeline(this.options).execute(state);
  }
}

/**
 * Roda (ou continua) o pipeline: pula o que já está em SUCCESS e tenta de novo o que falhou.
 * Se um documento ou os épicos falharem, para (status FAILURE + `state.errors`).
 * Se `signal` for cancelado, devolve o estado com o passo interrompido em PENDING; rodar de novo continua dali.
 * Não lança por falha de artefato; só por erro de uso (ex.: sem modelo) ou se `onChange` lançar.
 */
export function runPipeline(state: PipelineState, opts: PipelineOptions): Promise<PipelineState> {
  return new RunPipeline(opts).execute(state);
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
  return new RetryArtifact(opts).execute({ state, kind, epicId });
}
