import {
  createState,
  DOCUMENT_STEPS,
  exampleFromSchema,
  exportProject,
  getToolDefinition,
  type MockCall,
  MockProvider,
  type PipelineState,
  runPipeline,
} from "../src/index.js";

/** Nomes das tools: os documentos na ordem do pipeline, os passos por épico e o reparo de um trecho. */
export const DOC_TOOLS = DOCUMENT_STEPS.map((s) => getToolDefinition(s.promptRef)!.name);
export const BDD = "generate_bdd_scenarios";
export const STORIES = "create_user_stories";
export const REPAIR = "corrigir_trecho";

/** Identifica o passo pela tool usada na chamada. */
export const toolName = (c: MockCall) => c.tool?.name ?? "chat";
export const toolNames = (provider: MockProvider) => provider.calls.map(toolName);
export const callsOf = (provider: MockProvider, name: string) => provider.calls.filter((c) => toolName(c) === name);

export const systemOf = (c: MockCall) => c.messages[0]!.content;
export const lastMessage = (c: MockCall) => c.messages.at(-1)!.content;
/** Prompt de sistema da primeira chamada do passo. */
export const contextOf = (provider: MockProvider, name: string) => systemOf(callsOf(provider, name)[0]!);

export const newState = (input: Partial<Parameters<typeof createState>[0]> = {}) =>
  createState({ title: "T", prompt: "P", model: "m", ...input });

/** Opções rápidas para testes (sem espera entre tentativas). */
export const fastOpts = (provider: MockProvider) => ({ provider, model: "m", retryDelayMs: 0 }) as const;

/** Resposta válida para a tool da chamada; `marca` troca o prefixo do texto dos campos (para achar o contexto depois). */
export const validFor = (call: MockCall, extra: { marca?: string } = {}) => {
  const json = JSON.stringify(exampleFromSchema(call.tool!.parameters));
  // O zod descarta chaves extras, então o marcador entra no texto dos próprios campos.
  return extra.marca ? json.replaceAll("texto de exemplo para", extra.marca) : json;
};

/** Resposta que lança `error` nas chamadas em que `fails` for true e, nas demais, é a de `respond`. */
export const failWhen =
  (fails: (call: MockCall) => boolean, error: Error = httpError(400, "ruim"), respond = validFor) =>
  (call: MockCall) => {
    if (fails(call)) throw error;
    return respond(call);
  };

/** Os dois nomes que um passo usa: a chamada normal e o reparo de um trecho. */
export const stepOrRepair = (call: MockCall, name: string) => toolName(call) === name || toolName(call) === REPAIR;

/** Erro com o status HTTP que o provedor devolveria. */
export const httpError = (status: number, message = `HTTP ${status}`) => Object.assign(new Error(message), { status });

export const epic = (name: string, description = `épico ${name}`) => ({ name, description, features: ["f"] });

/** Resposta de `create_epics` com os épicos dados. */
export const epicsReply = (...epics: ReturnType<typeof epic>[]) => JSON.stringify({ epics });

/** Provedor que cria os épicos `names` e responde o resto com `respond`. */
export const mockEpics = (names: string[], respond: (call: MockCall) => string | Promise<string> = validFor) =>
  new MockProvider((call) =>
    toolName(call) === "create_epics" ? epicsReply(...names.map((name) => epic(name))) : respond(call),
  );

/** Projeto completo, com os épicos A e B, cada um com histórias e BDD. */
export const fullProject = (): Promise<PipelineState> =>
  runPipeline(
    newState({ title: "Meu app", prompt: "uma ideia", language: "en", provider: "openai", model: "gpt-x" }),
    fastOpts(mockEpics(["A", "B"])),
  );

/** O export como sai do arquivo `.json` de verdade. */
export const fileOf = (state: PipelineState) => JSON.parse(JSON.stringify(exportProject(state)));

/** Converte o arquivo para o v1, com documentos e BDD em string JSON. */
export const toV1 = (file: any) => ({
  ...file,
  schemaVersion: 1,
  artifacts: file.artifacts.map((a: any) => ({ ...a, content: JSON.stringify(a.content) })),
  epics: file.epics.map((e: any) => ({ ...e, bdd: JSON.stringify(e.bdd) })),
});

/** fetch falso: responde cada pedido com `reply` e guarda em `bodies` o corpo de cada um. */
export function fakeFetch(
  reply: (body: Record<string, any>, call: number, init: RequestInit) => Response | Promise<Response>,
) {
  const bodies: Record<string, any>[] = [];
  const fetch = (async (_input: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(init?.body as string));
    return reply(bodies.at(-1)!, bodies.length, init!);
  }) as typeof globalThis.fetch;
  return { fetch, bodies };
}

/** Resposta de chat completion sem stream. */
export const completion = (message: object, finish = "stop"): Response =>
  Response.json({ choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", ...message } }] });

/** Resposta em stream, já completa, com um evento para cada pedaço. */
export function streamReply(chunks: object[]): Response {
  const events = [...chunks.map((chunk) => JSON.stringify(chunk)), "[DONE]"];
  const body = events.map((event) => `data: ${event}\n\n`).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}
