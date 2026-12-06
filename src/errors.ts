export class PromptNotFoundError extends Error {
  constructor(key: string) {
    super(`Prompt não encontrado: ${key}`);
    this.name = "PromptNotFoundError";
  }
}

export class PromptLocaleNotAvailableError extends Error {
  constructor(key: string, locale: string) {
    super(`O prompt ${key} não existe em ${locale}. Versão v1 só tem pt-BR.`);
    this.name = "PromptLocaleNotAvailableError";
  }
}

export class MissingModelError extends Error {
  constructor() {
    super("Informe `model` nas opções ou em `state.model`.");
    this.name = "MissingModelError";
  }
}

export class EmptyResponseError extends Error {
  constructor() {
    super("Resposta vazia do modelo — verifique se o modelo está carregado e tente novamente.");
    this.name = "EmptyResponseError";
  }
}

export class IncompleteResponseError extends Error {
  /** Trecho (até 500 caracteres) do que o modelo devolveu, para diagnóstico. */
  readonly snippet?: string;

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
