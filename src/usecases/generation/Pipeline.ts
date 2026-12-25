import { type IncompleteResponseError, MissingModelError, PromptNotFoundError } from "../../domain/errors.js";
import type { StepEvent } from "../../domain/generation/machine.js";
import {
  type ContextMode,
  inputsOf,
  joinContext,
  listSteps,
  type Step,
  stepKey,
} from "../../domain/generation/steps.js";
import type { PipelineState } from "../../domain/generation/types.js";
import type { PromptCatalog } from "../../ports/generation/PromptCatalog.js";
import type { Provider } from "../../ports/generation/Provider.js";
import { v2Catalog } from "../../prompts/index.js";
import { UseCase } from "../UseCase.js";
import { addUsage, attemptUntilDone, type RetryOptions, safely } from "./attempts.js";
import { generateByField } from "./generators/compact.js";
import { generateStructured } from "./generators/structured.js";
import type { GenerationSettings, Generator, Profile } from "./generators/types.js";
import { resetStep } from "./state.js";
import { defaultWorkflow, type Workflow, type WorkflowStep } from "./workflow.js";

export interface PipelineOptions extends RetryOptions, GenerationSettings {
  provider: Provider;
  /** Modelo a usar; se omitido, usa `state.model`. */
  model?: string;
  /** Os passos a executar. Padrão: `defaultWorkflow`. */
  workflow?: Workflow;
  /** Padrão: "accumulated" (D4); no perfil "compact", "previous". */
  contextMode?: ContextMode;
  /**
   * Texto somado ao fim do contexto de todos os passos (ex.: decisões e premissas registradas pelo usuário).
   * Vai como está: quem chama escreve o enquadramento. Não é salvo no estado.
   */
  extraContext?: string;
  /** Prompts do app, procurados antes dos do pacote (ex.: um catálogo guardado no servidor do app). */
  prompts?: PromptCatalog;
  /**
   * "compact" é para modelos locais pequenos: gera cada artefato campo a campo, com os mesmos prompts.
   * Padrão: "default" (o artefato inteiro em uma chamada). Também aceita um gerador do app.
   */
  profile?: Profile;
  /**
   * Quantos passos por épico rodam ao mesmo tempo. Padrão: 1. Os passos de projeto são sempre em série,
   * porque cada um usa o anterior. Servidor local costuma atender um pedido por vez.
   */
  concurrency?: number;
  /** Texto parcial (streaming). `epicId` só vem nos passos por épico. */
  onProgress?(kind: string, partial: string, epicId?: string): void;
  /** Chamado a cada mudança do estado (status, artefato novo). Use para persistir. */
  onChange?: (state: PipelineState) => void;
}

const GENERATORS: Record<"default" | "compact", Generator> = {
  default: generateStructured,
  compact: generateByField,
};

/** Passos de projeto, depois os por épico, depois os de projeto que vêm depois deles. */
type Phase = "before" | "epic" | "after";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

const isDone = (step: Step) => step.status() === "SUCCESS";

/** Passo sem prompt é erro de montagem: aparece antes de qualquer chamada ao modelo. */
function assertPrompts(steps: readonly WorkflowStep[], { prompts, locale }: PipelineOptions) {
  const missing = steps.find(
    (step) => !step.prompt && !prompts?.get(step.promptRef, locale) && !v2Catalog.get(step.promptRef),
  );
  if (missing) throw new PromptNotFoundError(missing.promptRef);
}

class RunPipeline extends UseCase<PipelineState, PipelineState> {
  private readonly definitions: readonly WorkflowStep[];

  constructor(private readonly options: PipelineOptions) {
    super();
    this.definitions = (options.workflow ?? defaultWorkflow).steps;
  }

  async execute(state: PipelineState): Promise<PipelineState> {
    if (!this.definitions.every((definition) => this.modelOf(definition, state))) throw new MissingModelError();
    const { concurrency = 1, signal } = this.options;
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new RangeError("`concurrency` deve ser um número inteiro a partir de 1.");
    }
    assertPrompts(this.definitions, this.options);

    // Erro de um passo já em SUCCESS é resíduo.
    for (const step of listSteps(state, this.definitions)) {
      if (isDone(step)) delete state.errors[stepKey(step)];
    }

    const tried = new Set<string>();
    // A lista é refeita a cada busca: os passos por épico nascem durante a execução.
    const takeNext = (phase: Phase) => {
      const step = listSteps(state, this.definitions).find(
        (s) => this.phaseOf(s.definition) === phase && !isDone(s) && !tried.has(stepKey(s)),
      );
      if (step) tried.add(stepKey(step));
      return step;
    };

    if (signal?.aborted) return state;
    if (!(await this.runInOrder(state, () => takeNext("before")))) return state;
    await this.runEpicSteps(state, concurrency, () => takeNext("epic"));
    const epicsDone = listSteps(state, this.definitions).every((step) => !step.epicId || isDone(step));
    if (epicsDone && !signal?.aborted) await this.runInOrder(state, () => takeNext("after"));
    return state;
  }

  private phaseOf(definition: WorkflowStep): Phase {
    if (definition.scope === "epic") return "epic";
    const firstOfEpic = this.definitions.findIndex((d) => d.scope === "epic");
    return firstOfEpic >= 0 && this.definitions.indexOf(definition) > firstOfEpic ? "after" : "before";
  }

  private modelOf(definition: WorkflowStep, state: PipelineState) {
    return definition.model ?? this.options.model ?? state.model;
  }

  private profileOf(definition: WorkflowStep): Profile {
    return definition.profile ?? this.options.profile ?? "default";
  }

  // Todos os artefatos anteriores juntos enchem o contexto de um modelo local.
  private contextModeOf(definition: WorkflowStep): ContextMode {
    return this.options.contextMode ?? (this.profileOf(definition) === "compact" ? "previous" : "accumulated");
  }

  /** Um passo de cada vez; para na primeira falha. */
  private async runInOrder(state: PipelineState, takeNext: () => Step<WorkflowStep> | undefined) {
    for (let step = takeNext(); step; step = takeNext()) {
      if (!(await this.runStep(state, step))) return false;
    }
    return true;
  }

  /** Até `concurrency` passos por vez. Falha em um épico não atrapalha os outros. */
  private async runEpicSteps(
    state: PipelineState,
    concurrency: number,
    takeNext: () => Step<WorkflowStep> | undefined,
  ) {
    const runs = new Map<string, Promise<boolean>>();
    let failed = false;
    const stopped = () => failed || this.options.signal?.aborted;

    /** Espera os passos do mesmo épico que este cita. Sem um que entraria no contexto, fica para a próxima. */
    const runWhenReady = async (step: Step<WorkflowStep>) => {
      const { uses, usesPrevious = [] } = step.definition;
      const needed = inputsOf(step.definition, this.contextModeOf(step.definition));
      let ready = true;
      for (const kind of [...uses, ...usesPrevious]) {
        const run = runs.get(`${kind}:${step.epicId}`);
        if (run && !(await run) && needed.includes(kind)) ready = false;
      }
      return ready && !stopped() && this.runStep(state, step);
    };

    const worker = async () => {
      for (let step = takeNext(); step && !stopped(); step = takeNext()) {
        // Registrado antes de qualquer espera, para quem depende deste passo encontrá-lo.
        const run = runWhenReady(step);
        runs.set(stepKey(step), run);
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
  private async runStep(state: PipelineState, step: Step<WorkflowStep>): Promise<boolean> {
    const { maxRetries, retryDelayMs, onError, onChange, signal } = this.options;
    const key = stepKey(step);
    const send = (event: StepEvent) => {
      step.send(event);
      onChange?.(state);
    };

    const { ok } = await attemptUntilDone({
      key,
      logContext: { projectId: state.id },
      maxRetries,
      retryDelayMs,
      beforeEach: () => send("START"),
      run: async (feedback) => step.save(await this.generate(state, step, feedback)),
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

  private generate(state: PipelineState, step: Step<WorkflowStep>, feedback?: IncompleteResponseError) {
    const { definition, epicId } = step;
    const { extraContext, prompts, filters, texts, locale, signal } = this.options;
    const profile = this.profileOf(definition);
    const generate = typeof profile === "function" ? profile : GENERATORS[profile];
    return generate({
      artifact: definition,
      context: joinContext([step.context(this.contextModeOf(definition)), extraContext?.trim()]),
      language: state.language,
      model: this.modelOf(definition, state)!,
      feedback,
      provider: definition.provider ?? this.options.provider,
      prompts,
      filters,
      texts,
      locale,
      signal,
      onUsage: (usage) => {
        state.usage = addUsage(state.usage, usage);
      },
      onProgress: (partial) =>
        safely("onProgress", { projectId: state.id }, () =>
          this.options.onProgress?.(definition.kind, partial, epicId),
        ),
    });
  }
}

interface RetryInput {
  state: PipelineState;
  kind: string;
  /** Só para passos por épico; se omitido, todos os épicos. */
  epicId?: string;
}

class RetryArtifact extends UseCase<RetryInput, PipelineState> {
  constructor(private readonly options: PipelineOptions) {
    super();
  }

  async execute({ state, kind, epicId }: RetryInput): Promise<PipelineState> {
    const { steps } = this.options.workflow ?? defaultWorkflow;
    // Antes de apagar: sem o prompt, não há como refazer.
    assertPrompts(steps, this.options);
    resetStep(state, steps, kind, epicId);
    this.options.onChange?.(state);
    return new RunPipeline(this.options).execute(state);
  }
}

/**
 * Roda (ou continua) o pipeline: pula o que já está em SUCCESS e tenta de novo o que falhou.
 * Se um passo de projeto falhar, para (status FAILURE + `state.errors`).
 * Se `signal` for cancelado, devolve o estado com o passo interrompido em PENDING; rodar de novo continua dali.
 * Não lança por falha de artefato; só por erro de uso (ex.: sem modelo) ou se `onChange` lançar.
 */
export function runPipeline(state: PipelineState, opts: PipelineOptions): Promise<PipelineState> {
  return new RunPipeline(opts).execute(state);
}

/**
 * Refaz um artefato (e só o que depende dele), reaproveitando o que veio antes.
 * Regra de invalidação:
 * - passo de projeto: apaga ele e os de projeto seguintes (com `epics`, os épicos e tudo o que há neles);
 * - passo por épico (ex.: `bdd`): refaz só ele, no épico `epicId` ou em todos.
 * Use outro `provider` em `opts` para trocar de provedor na retentativa.
 */
export function retryArtifact(
  state: PipelineState,
  opts: PipelineOptions,
  kind: string,
  epicId?: string,
): Promise<PipelineState> {
  return new RetryArtifact(opts).execute({ state, kind, epicId });
}
