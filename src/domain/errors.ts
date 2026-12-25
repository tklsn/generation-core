export class PromptNotFoundError extends Error {
  constructor(key: string) {
    super(`Prompt não encontrado: ${key}`);
    this.name = "PromptNotFoundError";
  }
}

export class PromptLocaleNotAvailableError extends Error {
  constructor(key: string, locale: string) {
    super(`O prompt ${key} não existe em ${locale}. Os prompts do pacote só têm pt-BR.`);
    this.name = "PromptLocaleNotAvailableError";
  }
}

export class MissingModelError extends Error {
  constructor() {
    super("Informe `model` nas opções ou em `state.model`.");
    this.name = "MissingModelError";
  }
}

export class EpicNotFoundError extends Error {
  constructor(epicId: string) {
    super(`Não há épico com o id ${epicId} neste projeto.`);
    this.name = "EpicNotFoundError";
  }
}

export class UnknownStepError extends Error {
  constructor(kind: string) {
    super(`Não há o passo "${kind}" no workflow.`);
    this.name = "UnknownStepError";
  }
}

/** Montagem inválida de um `Workflow`; a mensagem diz o passo e o que fazer. */
export class WorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowError";
  }
}

export class EmptyResponseError extends Error {
  constructor() {
    super("Resposta vazia do modelo — verifique se o modelo está carregado e tente novamente.");
    this.name = "EmptyResponseError";
  }
}

/** Um campo inválido da resposta: `path` aponta onde (ex.: `["features", 0, "name"]`). */
export interface OutputIssue {
  path: (string | number)[];
  message: string;
}

export class IncompleteResponseError extends Error {
  /** Trecho (até 500 caracteres) do que o modelo devolveu, para diagnóstico. */
  readonly snippet?: string;
  /** Campos inválidos, quando a resposta era um JSON legível; permite refazer só esses campos. */
  issues: OutputIssue[] = [];
  /** O JSON que o modelo devolveu (parcial/inválido), para reaproveitar o que está certo. */
  value?: unknown;

  constructor(
    /** O que faltou: "JSON inválido" ou o campo vazio/ausente. */
    readonly reason?: string,
    raw?: string,
  ) {
    super(
      `Resposta incompleta do modelo — o JSON retornado está inválido ou com campos vazios${reason ? ` (${reason})` : ""}.`,
    );
    this.name = "IncompleteResponseError";
    this.snippet = raw?.slice(0, 500);
  }
}

export class ResponseTruncatedError extends Error {
  constructor() {
    super("Resposta cortada pelo limite de tokens de saída do modelo — o JSON ficou incompleto.");
    this.name = "ResponseTruncatedError";
  }
}

export class ModelRefusalError extends Error {
  constructor(readonly refusal: string) {
    super(`O modelo recusou responder: ${refusal}`);
    this.name = "ModelRefusalError";
  }
}
