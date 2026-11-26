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
  constructor() {
    super("Resposta incompleta do modelo — o JSON retornado está inválido ou com campos vazios.");
    this.name = "IncompleteResponseError";
  }
}
