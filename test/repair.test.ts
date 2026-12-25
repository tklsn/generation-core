import { describe, expect, it } from "vitest";
import { z } from "zod";
import { stripThinking, visibleText } from "../src/adapters/generation/openai/thinking.js";
import {
  createProvider,
  defaultWorkflow,
  generateArtifact,
  MockProvider,
  retryArtifact,
  runPipeline,
  stripNulls,
  toStrictSchema,
} from "../src/index.js";
import { parseJsonObject } from "../src/json.js";
import {
  BDD,
  completion,
  epic,
  epicsReply,
  failWhen,
  fakeFetch,
  fastOpts,
  lastMessage,
  newState,
  REPAIR,
  streamReply,
  toolName,
  validFor,
} from "./helpers.js";

const Flows = z.object({ flows: z.array(z.string().min(1)).min(1) });

/** Gera uma lista a partir de `draft`; `fix` responde a cada pedido de reparo. */
async function generateFlows(draft: string[], fix: () => string) {
  const provider = new MockProvider((call) =>
    JSON.stringify(toolName(call) === REPAIR ? { value: fix() } : { flows: draft }),
  );
  const request = { provider, model: "m", promptRef: "sofia:starter:epic-map", context: "x", schema: Flows };
  const result = generateArtifact({ ...request, maxRetries: 0 });
  return { result, repairs: () => provider.calls.length - 1 };
}

describe("reparo de listas", () => {
  it("conserta na mesma rodada todos os itens copiados do molde", async () => {
    let n = 0;
    const { result, repairs } = await generateFlows(["<a>", "<b>", "<c>", "<d>", "bom"], () => `fluxo ${++n}`);
    expect((await result).value.flows).toEqual(["fluxo 4", "fluxo 3", "fluxo 2", "fluxo 1", "bom"]);
    expect(repairs()).toBe(4);
  });

  it("descarta as cópias de um item sem perguntar ao modelo", async () => {
    const { result, repairs } = await generateFlows(["Login", "Pagar", "pagar ", "Pagar"], () => "Pagar");
    expect((await result).value.flows).toEqual(["Login", "Pagar"]);
    expect(repairs()).toBe(0);
  });

  it("item que aparece duas vezes fica", async () => {
    const { result } = await generateFlows(["Login", "Pagar", "Pagar"], () => "x");
    expect((await result).value.flows).toEqual(["Login", "Pagar", "Pagar"]);
  });

  it("lista que só repete um texto é loop, e continua sendo rejeitada", async () => {
    const { result } = await generateFlows(["Pagar", "Pagar", "Pagar", "Pagar", "Pagar"], () => "Pagar");
    await expect(result).rejects.toThrow("mesmo item repetido");
  });

  it("o único item sem conserto não é descartado: o erro diz o que há de errado nele", async () => {
    const { result } = await generateFlows(["<a>"], () => "<a>");
    await expect(result).rejects.toThrow("repete o molde do prompt");
  });
});

describe("campo com valor padrão", () => {
  it("o reparo entra nele", async () => {
    const schema = z.object({ itens: z.array(z.string().min(3)).default([]) });
    const provider = new MockProvider((call) => {
      if (toolName(call) === REPAIR) return JSON.stringify({ value: "corrigido" });
      return toolName(call) === "lista" ? JSON.stringify({ itens: ["válido", "x"] }) : validFor(call);
    });
    const step = {
      kind: "lista",
      scope: "project" as const,
      schema,
      uses: ["prompt"],
      prompt: { header: "%{context}%" },
    };
    const workflow = defaultWorkflow.add(step);
    const state = await runPipeline(newState(), { ...fastOpts(provider), maxRetries: 1, workflow });

    expect(state.extras?.lista?.content).toEqual({ itens: ["válido", "corrigido"] });
  });
});

describe("épicos", () => {
  it("compact: a segunda pergunta não cria épicos repetidos", async () => {
    const provider = new MockProvider((call) => {
      if (toolName(call) !== "create_epics") return validFor(call);
      const isSecond = lastMessage(call).startsWith("Compare");
      const names = isSecond ? ["Relatórios", "relatórios", "Cadastro"] : ["Cadastro"];
      return epicsReply(...names.map((name) => epic(name)));
    });
    const state = await runPipeline(newState(), { ...fastOpts(provider), profile: "compact" });
    expect(state.epics.map((e) => e.name)).toEqual(["Cadastro", "Relatórios"]);
  });

  it("refazer os épicos apaga os erros dos épicos antigos", async () => {
    const failing = new MockProvider(failWhen((call) => toolName(call) === BDD));
    const state = await runPipeline(newState(), fastOpts(failing));
    expect(Object.keys(state.errors)).toHaveLength(state.epics.length);
    await retryArtifact(state, fastOpts(new MockProvider()), "epics");
    expect(state.errors).toEqual({});
  });
});

describe("leitura da resposta", () => {
  it.each([
    ['{"a":"x"}\nObs.: a rota é /users/{id}.', { a: "x" }],
    ['A rota {id} devolve {"a":"}{ \\" }"} e só.', { a: '}{ " }' }],
    ['```json\n{"a":{"b":1}}\n```', { a: { b: 1 } }],
    ['{"a":[{"b":1}', null],
    ["[1,2]", null],
    ["sem json", null],
  ])("acha o objeto em %j", (raw, expected) => {
    expect(parseJsonObject(raw)).toEqual(expected);
  });

  it("mantém as tags <think> que fazem parte do JSON e tira o raciocínio de antes", () => {
    const json = '{"a":"apaga <think>x</think> e para em </think>"}';
    expect(stripThinking(json)).toBe(json);
    expect(stripThinking(`<think>hum</think>\n{"a":1}`)).toBe('{"a":1}');
    expect(stripThinking(`hum, vejamos</think>{"a":1}`)).toBe('{"a":1}');
    expect(visibleText('{"a":"usa a tag <think> no')).toBe('{"a":"usa a tag <think> no');
    expect(visibleText("oi <think>hum")).toBe("oi");
  });

  it("com duas tool calls, vale a primeira, com e sem stream", async () => {
    const call = (index: number, args: string) => ({
      index,
      id: `c${index}`,
      type: "function",
      function: { name: "f", arguments: args },
    });
    const pieces = [call(0, '{"flows":'), call(0, '["a"]}'), call(1, '{"flows":["b"]}')];
    const { fetch } = fakeFetch(({ stream }) => {
      if (stream) return streamReply(pieces.map((piece) => ({ choices: [{ delta: { tool_calls: [piece] } }] })));
      const toolCalls = [call(0, '{"flows":["a"]}'), call(1, '{"flows":["b"]}')];
      return completion({ tool_calls: toolCalls }, "tool_calls");
    });
    const provider = createProvider({ provider: "anthropic", apiKey: "k", fetch });
    const request = { provider, model: "m", promptRef: "sofia:starter:epic-map", context: "x", schema: Flows };
    expect((await generateArtifact(request)).value).toEqual({ flows: ["a"] });
    expect((await generateArtifact({ ...request, onProgress: () => {} })).value).toEqual({ flows: ["a"] });
  });
});

describe("modo estrito da OpenAI", () => {
  const Field = z.object({
    format: z.string().max(9),
    pattern: z.string().optional(),
    due: z.string().nullable(),
    owner: z.object({ email: z.string().nullable(), phone: z.string().optional() }).nullable(),
  });
  const parameters = z.toJSONSchema(z.object({ fields: z.array(Field) })) as Record<string, unknown>;

  it("não apaga campos que têm nome de palavra-chave", () => {
    const strict = toStrictSchema({ name: "t", description: "", parameters }) as any;
    const item = strict.properties.fields.items;
    expect(Object.keys(item.properties)).toEqual(["format", "pattern", "due", "owner"]);
    expect(item.required).toEqual(["format", "pattern", "due", "owner"]);
    expect(item.properties.format).toEqual({ type: "string" });
  });

  it("tira o null só dos campos opcionais", () => {
    const answer = { fields: [{ format: "x", pattern: null, due: null, owner: { email: null, phone: null } }] };
    expect(stripNulls(answer, parameters)).toEqual({ fields: [{ format: "x", due: null, owner: { email: null } }] });
    const noOwner = { fields: [{ format: "x", pattern: null, due: "hoje", owner: null }] };
    expect(stripNulls(noOwner, parameters)).toEqual({ fields: [{ format: "x", due: "hoje", owner: null }] });
    expect(stripNulls({ a: null, b: 1 })).toEqual({ b: 1 });
  });

  it("generateArtifact devolve o null que o schema aceita", async () => {
    const { fetch } = fakeFetch(() => completion({ content: '{"title":"a","due":null,"note":null}' }));
    const schema = z.object({ title: z.string(), due: z.string().nullable(), note: z.string().optional() });
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });
    const { value } = await generateArtifact({
      provider,
      model: "m",
      promptRef: "sofia:starter:epic-map",
      context: "x",
      schema,
    });
    expect(value).toEqual({ title: "a", due: null });
  });
});
