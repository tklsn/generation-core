import { type MockCall, type MockProvider, exampleFromSchema } from "../src/index.js";

/** Identifica o passo pela tool usada na chamada. */
export const toolName = (c: MockCall) => c.tool?.name ?? "chat";

export const systemOf = (c: MockCall) => c.messages[0]!.content;

/** Opções rápidas para testes (sem espera entre tentativas). */
export const fastOpts = (provider: MockProvider) => ({ provider, model: "m", retryDelayMs: 0 }) as const;

/** Resposta válida para a tool da chamada, com campos extras opcionais (marcadores). */
export const validFor = (call: MockCall, extra: object = {}) =>
  JSON.stringify({ ...(exampleFromSchema(call.tool!.parameters) as object), ...extra });
