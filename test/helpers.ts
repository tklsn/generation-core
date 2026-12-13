import { type MockCall, type MockProvider, exampleFromSchema } from "../src/index.js";

/** Identifica o passo pela tool usada na chamada. */
export const toolName = (c: MockCall) => c.tool?.name ?? "chat";

export const systemOf = (c: MockCall) => c.messages[0]!.content;

/** Opções rápidas para testes (sem espera entre tentativas). */
export const fastOpts = (provider: MockProvider) => ({ provider, model: "m", retryDelayMs: 0 }) as const;

/** Resposta válida para a tool da chamada; `marca` troca o prefixo do texto dos campos (para achar o contexto depois). */
export const validFor = (call: MockCall, extra: { marca?: string } = {}) => {
  const json = JSON.stringify(exampleFromSchema(call.tool!.parameters));
  // O zod descarta chaves extras, então o marcador entra no texto dos próprios campos.
  return extra.marca ? json.replaceAll("texto de exemplo para", extra.marca) : json;
};

/** Os dois nomes que um passo usa: a chamada normal e o reparo de um trecho. */
export const stepOrRepair = (call: MockCall, name: string) =>
  call.tool!.name === name || call.tool!.name === "corrigir_trecho";
