import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { requestedWaitMs } from "../src/adapters/generation/openai/errors.js";
import {
  createProvider,
  getToolDefinition,
  ModelRefusalError,
  OpenAICompatibleProvider,
  PROVIDER_URLS,
  ResponseTruncatedError,
  type ProviderName,
} from "../src/index.js";
import { completion, fakeFetch, streamReply } from "./helpers.js";

const TOOL = getToolDefinition("sofia:starter:expand-prompt")!;
const MESSAGES = [{ role: "system" as const, content: "sistema" }];

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, any>;
}

/** fetch simulado que sempre devolve `message` e guarda a requisição inteira, com URL e cabeçalhos. */
function capture(message: object) {
  const seen: Seen[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: String(input instanceof Request ? input.url : input),
      headers: new Headers(init?.headers),
      body: JSON.parse(init?.body as string),
    });
    return completion(message);
  }) as typeof globalThis.fetch;
  return { fetch, seen };
}

const errorResponse = (status: number, message: string) => Response.json({ error: { message } }, { status });

/** Pedido que só termina quando o provedor desiste dele. */
const hang = ({ signal }: RequestInit) =>
  new Promise<Response>((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));

/** Provedor com tempo limite curto, sem espera entre tentativas. */
const withTimeout = (fetch: typeof globalThis.fetch, timeoutMs: number) =>
  new OpenAICompatibleProvider({
    baseURL: "http://localhost/v1/",
    apiKey: "k",
    structuredMode: "tools",
    retryDelayMs: 0,
    timeoutMs,
    fetch,
  });

const toolCall = (args: string) => ({
  content: null,
  tool_calls: [{ id: "1", type: "function", function: { name: TOOL.name, arguments: args } }],
});

describe("adaptadores de provedor (fetch simulado, sem rede)", () => {
  it.each<ProviderName>(["anthropic", "openrouter"])("%s: URL e chave corretas", async (name) => {
    const { fetch, seen } = capture(toolCall('{"ok":1}'));
    const provider = createProvider({ provider: name, apiKey: "chave-de-teste", fetch });

    const out = await provider.chatWithTool(MESSAGES, "openai/gpt-x", TOOL);

    expect(out).toBe('{"ok":1}');
    const req = seen[0]!;
    expect(req.url).toBe(`${PROVIDER_URLS[name]}chat/completions`);
    expect(req.headers.get("authorization")).toBe("Bearer chave-de-teste");
    expect(req.body.tool_choice).toBe("required");
    expect(req.body.parallel_tool_calls).toBe(false);
    expect(req.body.tools[0].function.name).toBe(TOOL.name);
    expect(req.body.response_format).toBeUndefined();
    expect(req.body.model).toBe("openai/gpt-x");
    // acrescenta a mensagem `user` que alguns templates exigem
    expect(req.body.messages.at(-1).role).toBe("user");
  });

  it("openai: structured outputs estrito, sem tools, sem null nos opcionais", async () => {
    const { fetch, seen } = capture({ content: '{"a":1,"b":null,"c":{"d":null,"e":2}}' });
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });

    const out = await provider.chatWithTool(MESSAGES, "openai/gpt-x", TOOL);

    expect(JSON.parse(out)).toEqual({ a: 1, c: { e: 2 } });
    const req = seen[0]!;
    expect(req.body.model).toBe("gpt-x");
    expect(req.body.tools).toBeUndefined();
    expect(req.body.response_format.type).toBe("json_schema");
    const { schema, strict, name } = req.body.response_format.json_schema;
    expect([strict, name]).toEqual([true, TOOL.name]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(Object.keys(schema.properties));
    expect(JSON.stringify(schema)).not.toMatch(/minItems/);
  });

  it("openai: recusa e corte por tokens viram erros próprios", async () => {
    const mk = (message: object, finish: string) =>
      createProvider({ provider: "openai", apiKey: "k", fetch: fakeFetch(() => completion(message, finish)).fetch });
    await expect(mk({ content: null, refusal: "não posso" }, "stop").chatWithTool(MESSAGES, "m", TOOL)).rejects.toThrow(
      ModelRefusalError,
    );
    await expect(mk({ content: '{"a":' }, "length").chatWithTool(MESSAGES, "m", TOOL)).rejects.toThrow(
      ResponseTruncatedError,
    );
  });

  it("os cabeçalhos do app somam-se aos do provedor, e nenhum app é identificado por padrão", async () => {
    const sent = async (provider: ProviderName, defaultHeaders?: Record<string, string>) => {
      const { fetch, seen } = capture(toolCall("{}"));
      await createProvider({ provider, apiKey: "k", defaultHeaders, fetch }).chatWithTool(MESSAGES, "m", TOOL);
      return seen[0]!.headers;
    };
    const anthropic = await sent("anthropic", { "X-Title": "Meu app" });
    expect(anthropic.get("anthropic-version")).toBe("2023-06-01");
    expect(anthropic.get("x-title")).toBe("Meu app");

    const anonymous = await sent("openrouter");
    expect(anonymous.get("x-title")).toBeNull();
    expect(anonymous.get("http-referer")).toBeNull();

    const identified = await sent("openrouter", { "HTTP-Referer": "https://exemplo.com", "X-Title": "Meu app" });
    expect(identified.get("http-referer")).toBe("https://exemplo.com");
    expect(identified.get("x-title")).toBe("Meu app");
  });

  it.each<ProviderName>(["ollama", "lmstudio"])("%s: json_schema estrito, sem tools, sem chave real", async (name) => {
    const { fetch, seen } = capture({ content: '{"overview":"x"}' });
    const provider = createProvider({ provider: name, fetch });

    const out = await provider.chatWithTool(MESSAGES, "llama", TOOL);

    expect(out).toBe('{"overview":"x"}');
    const req = seen[0]!;
    expect(req.url).toBe(`${PROVIDER_URLS[name]}chat/completions`);
    expect(req.body.response_format.type).toBe("json_schema");
    expect(req.body.response_format.json_schema).toMatchObject({ name: TOOL.name, strict: true });
    expect(req.body.tools).toBeUndefined();
  });

  it("baseURL sobrescreve o padrão (Ollama em outra máquina)", async () => {
    const { fetch, seen } = capture({ content: "{}" });
    const provider = createProvider({ provider: "ollama", baseURL: "http://192.168.0.5:11434/v1/", fetch });
    await provider.chatWithTool(MESSAGES, "m", TOOL);
    expect(seen[0]!.url).toBe("http://192.168.0.5:11434/v1/chat/completions");
  });

  it("chat simples remove <think> da resposta", async () => {
    const { fetch } = capture({ content: "<think>raciocínio</think>resposta" });
    const provider = createProvider({ provider: "ollama", fetch });
    expect(await provider.chat(MESSAGES, "m")).toBe("resposta");
  });

  it("timeout na segunda chamada também é definitivo: o pipeline não espera tudo de novo", async () => {
    const { fetch, bodies } = fakeFetch((_, call, init) => (call === 1 ? errorResponse(429, "rate") : hang(init)));
    await expect(withTimeout(fetch, 20).chat(MESSAGES, "m")).rejects.toMatchObject({ retryable: false });
    expect(bodies).toHaveLength(2);
  });

  it("tenta de novo uma vez em erro transitório (429) e falha em erro 4xx", async () => {
    const chat = (fetch: typeof globalThis.fetch) =>
      createProvider({ provider: "ollama", fetch, retryDelayMs: 0 }).chat(MESSAGES, "m");

    const flaky = fakeFetch((_, call) => (call === 1 ? errorResponse(429, "rate") : completion({ content: "ok" })));
    expect(await chat(flaky.fetch)).toBe("ok");
    expect(flaky.bodies).toHaveLength(2);

    const bad = fakeFetch(() => errorResponse(400, "inválido"));
    await expect(chat(bad.fetch)).rejects.toThrow();
    expect(bad.bodies).toHaveLength(1);
  });

  it("openai: streaming de structured outputs acumula o conteúdo", async () => {
    const { fetch: f } = fakeFetch(() =>
      streamReply([
        { choices: [{ delta: { content: '{"a":' } }] },
        { choices: [{ delta: { content: "1}" }, finish_reason: "stop" }] },
      ]),
    );
    const partials: string[] = [];
    const out = await createProvider({ provider: "openai", apiKey: "k", fetch: f }).chatWithTool(
      MESSAGES,
      "m",
      TOOL,
      (p) => partials.push(p),
    );
    expect(out).toBe('{"a":1}');
    expect(partials.at(-1)).toBe('{"a":1}');
  });

  it("streaming: acumula os pedaços e entrega o texto parcial", async () => {
    const { fetch: f } = fakeFetch(() =>
      streamReply([
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"a":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"b"}' } }] } }] },
      ]),
    );

    const partials: string[] = [];
    const out = await createProvider({ provider: "anthropic", apiKey: "k", fetch: f }).chatWithTool(
      MESSAGES,
      "m",
      TOOL,
      (p) => partials.push(p),
    );
    expect(out).toBe('{"a":"b"}');
    expect(partials).toEqual(['{"a":', '{"a":"b"}']);
  });
});

describe("compatibilidade com modelos", () => {
  /** Servidor que recusa com 400 o pedido para o qual `reject` devolve uma mensagem. */
  function make(reject: (body: Record<string, any>) => string | undefined) {
    const { fetch, bodies: seen } = fakeFetch((body) => {
      const message = reject(body);
      return message ? errorResponse(400, message) : completion({ content: '```json\n{"a":1}\n```' });
    });
    return { provider: createProvider({ provider: "openrouter", apiKey: "k", fetch, retryDelayMs: 0 }), seen };
  }

  it("não envia temperature", async () => {
    const { provider, seen } = make(() => undefined);
    await provider.chatWithTool(MESSAGES, "m", TOOL);
    expect(seen[0]).not.toHaveProperty("temperature");
  });

  it("sem tools: cai até o schema em texto e lembra a escolha", async () => {
    const { provider, seen } = make((b) => (b.tools ? "tools is not supported" : undefined));

    expect(await provider.chatWithTool(MESSAGES, "m", TOOL)).toBe('{"a":1}');
    expect(seen.map((b) => b.tool_choice)).toEqual(["required", "auto", undefined]);
    expect(seen[2]!.messages.at(-1).content).toContain("JSON Schema");

    await provider.chatWithTool(MESSAGES, "m", TOOL);
    expect(seen).toHaveLength(4);
  });

  it("recusa de parallel_tool_calls tira só esse parâmetro", async () => {
    const { provider, seen } = make((b) =>
      "parallel_tool_calls" in b ? "Unknown parameter: parallel_tool_calls" : undefined,
    );
    await provider.chatWithTool(MESSAGES, "m", TOOL);
    expect(seen[1]!.tool_choice).toBe("required");
    expect(seen[1]).not.toHaveProperty("parallel_tool_calls");
  });

  it("modelo sem system recebe tudo como user", async () => {
    const { provider, seen } = make((b) =>
      b.messages.some((m: { role: string }) => m.role === "system") ? "System role not supported" : undefined,
    );
    await provider.chatWithTool(MESSAGES, "m", TOOL);
    await provider.chat(MESSAGES, "m");
    expect(seen.at(-1)!.messages.map((m: { role: string }) => m.role)).toEqual(["user"]);
  });

  it("se tudo for recusado, lança o primeiro erro", async () => {
    const { provider, seen } = make((b) => (b.tool_choice === "required" ? "primeiro" : "depois"));
    await expect(provider.chatWithTool(MESSAGES, "m", TOOL)).rejects.toThrow("primeiro");
    expect(seen).toHaveLength(3);
  });
});

describe("recuperação de erros", () => {
  const encoder = new TextEncoder();

  /** Stream com os textos dados; `broken` derruba a conexão no fim. */
  function streamOf(texts: string[], { broken = false, finish = "stop" } = {}): Response {
    const chunks = texts.map((content) => ({ choices: [{ delta: { content }, finish_reason: finish }] }));
    const events = [...chunks.map((c) => JSON.stringify(c)), ...(broken ? [] : ["[DONE]"])];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const event = events.shift();
        if (event) controller.enqueue(encoder.encode(`data: ${event}\n\n`));
        else if (broken) controller.error(new Error("conexão caiu"));
        else controller.close();
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  }

  it("stream: repete a falha transitória antes do primeiro texto", async () => {
    const { bodies: seen, fetch } = fakeFetch((_, call) =>
      call === 1 ? errorResponse(503, "fora") : streamOf(["o", "i"]),
    );
    const partials: string[] = [];
    const provider = createProvider({ provider: "ollama", fetch, retryDelayMs: 0 });
    expect(await provider.chat(MESSAGES, "m", (p) => partials.push(p))).toBe("oi");
    expect(partials).toEqual(["o", "oi"]);
    expect(seen).toHaveLength(2);
  });

  it("stream: não repete depois de entregar texto", async () => {
    const { bodies: seen, fetch } = fakeFetch(() => streamOf(["parte"], { broken: true }));
    const partials: string[] = [];
    const provider = createProvider({ provider: "ollama", fetch, retryDelayMs: 0 });
    await expect(provider.chat(MESSAGES, "m", (p) => partials.push(p))).rejects.toThrow();
    expect(partials).toEqual(["parte"]);
    expect(seen).toHaveLength(1);
  });

  it("stream: corte por tokens é erro só na saída estruturada", async () => {
    const { fetch } = fakeFetch(() => streamOf(['{"a":'], { finish: "length" }));
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });
    await expect(provider.chatWithTool(MESSAGES, "m", TOOL, () => {})).rejects.toThrow(ResponseTruncatedError);
    expect(await provider.chat(MESSAGES, "m", () => {})).toBe('{"a":');
  });

  it("stream_options recusado sai do pedido e não volta para o mesmo modelo", async () => {
    const { bodies: seen, fetch } = fakeFetch((body) =>
      body.stream_options ? errorResponse(400, "unknown field stream_options") : streamOf(["oi"]),
    );
    const provider = createProvider({ provider: "openrouter", apiKey: "k", fetch });
    const chat = (model: string) =>
      provider.chat(
        MESSAGES,
        model,
        () => {},
        () => {},
      );
    expect(await chat("m")).toBe("oi");
    await chat("m");
    await chat("outro");
    expect(seen.map((b) => [b.model, "stream_options" in b])).toEqual([
      ["m", true],
      ["m", false],
      ["m", false],
      ["outro", true],
      ["outro", false],
    ]);
  });

  it("openai: sem structured outputs cai para tools e mantém os null", async () => {
    const { bodies: seen, fetch } = fakeFetch((body) =>
      body.response_format
        ? errorResponse(400, "response_format is not supported")
        : completion(toolCall('{"a":null}')),
    );
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });
    expect(await provider.chatWithTool(MESSAGES, "m", TOOL)).toBe('{"a":null}');
    expect(seen.map((b) => b.tool_choice)).toEqual([undefined, "required"]);
  });

  it("local: envia o schema original e a amostragem de cada tipo de chamada", async () => {
    const { bodies: seen, fetch } = fakeFetch(() => completion({ content: '{"a":null}' }));
    const provider = createProvider({ provider: "ollama", fetch });
    expect(await provider.chatWithTool(MESSAGES, "m", TOOL)).toBe('{"a":null}');
    await provider.chat(MESSAGES, "m");
    expect(seen[0]!.response_format.json_schema.schema).toEqual(TOOL.parameters);
    expect(seen.map((b) => [b.temperature, b.max_tokens])).toEqual([
      [undefined, 2048],
      [0.2, 2048],
    ]);
  });

  it("429: espera o tempo pedido pelo servidor antes de repetir", async () => {
    const times: number[] = [];
    const { fetch } = fakeFetch(() => {
      times.push(performance.now());
      if (times.length > 1) return completion({ content: "oi" });
      return Response.json({ error: { message: "limite" } }, { status: 429, headers: { "retry-after-ms": "40" } });
    });
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch, retryDelayMs: 0 });
    expect(await provider.chat(MESSAGES, "m")).toBe("oi");
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(38);
  });

  it.each([
    [{ "retry-after": "2" }, 2000],
    [{ "retry-after-ms": "250", "retry-after": "1" }, 250],
    [{ "retry-after": "86400" }, undefined],
    [{ "retry-after": "logo" }, undefined],
    [{}, undefined],
  ])("espera pedida por %j: %s ms", (headers, expected) => {
    const error = new OpenAI.APIError(429, undefined, "limite", new Headers(headers as Record<string, string>));
    expect(requestedWaitMs(error)).toBe(expected);
  });

  it("espera pedida como data", () => {
    const date = new Date(Date.now() + 10_000).toUTCString();
    const wait = requestedWaitMs(new OpenAI.APIError(429, undefined, "limite", new Headers({ "retry-after": date })));
    expect(wait).toBeGreaterThan(8000);
    expect(wait).toBeLessThanOrEqual(10_000);
  });

  it("stream que para no meio vira timeout, sem repetir nem passar por resposta completa", async () => {
    const { fetch, bodies } = fakeFetch((_, __, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"parte"}}]}\n\n'));
          init.signal!.addEventListener("abort", () => controller.error(init.signal!.reason));
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    });
    const provider = withTimeout(fetch, 30);
    const partials: string[] = [];
    await expect(provider.chat(MESSAGES, "m", (p) => partials.push(p))).rejects.toMatchObject({
      name: "Error",
      message: "O modelo parou de responder no meio do stream.",
      retryable: false,
    });
    expect(partials).toEqual(["parte"]);
    expect(bodies).toHaveLength(1);
  });

  it("timeout não é repetido e avisa o pipeline para não repetir", async () => {
    const { fetch, bodies } = fakeFetch((_, __, init) => hang(init));
    await expect(withTimeout(fetch, 5).chat(MESSAGES, "m")).rejects.toMatchObject({ retryable: false });
    expect(bodies).toHaveLength(1);
  });
});
