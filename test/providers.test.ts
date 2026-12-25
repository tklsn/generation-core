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

const TOOL = getToolDefinition("sofia:starter:expand-prompt")!;
const MESSAGES = [{ role: "system" as const, content: "sistema" }];

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, any>;
}

/** fetch simulado: guarda a requisição e devolve uma resposta de chat completion. */
function fakeFetch(message: object, seen: Seen[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: String(input instanceof Request ? input.url : input),
      headers: new Headers(init?.headers),
      body: JSON.parse(init?.body as string),
    });
    const body = JSON.stringify({
      id: "x",
      object: "chat.completion",
      created: 0,
      model: "m",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", ...message } }],
    });
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const toolCall = (args: string) => ({
  content: null,
  tool_calls: [{ id: "1", type: "function", function: { name: TOOL.name, arguments: args } }],
});

describe("adaptadores de provedor (fetch simulado, sem rede)", () => {
  it.each<ProviderName>(["anthropic", "openrouter"])("%s: URL e chave corretas", async (name) => {
    const seen: Seen[] = [];
    const provider = createProvider({
      provider: name,
      apiKey: "chave-de-teste",
      fetch: fakeFetch(toolCall('{"ok":1}'), seen),
    });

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
    const seen: Seen[] = [];
    const provider = createProvider({
      provider: "openai",
      apiKey: "k",
      fetch: fakeFetch({ content: '{"a":1,"b":null,"c":{"d":null,"e":2}}' }, seen),
    });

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
    const mk = (message: object, finish: string) => {
      const f = (async () =>
        new Response(
          JSON.stringify({
            choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", ...message } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof fetch;
      return createProvider({ provider: "openai", apiKey: "k", fetch: f });
    };
    await expect(mk({ content: null, refusal: "não posso" }, "stop").chatWithTool(MESSAGES, "m", TOOL)).rejects.toThrow(
      ModelRefusalError,
    );
    await expect(mk({ content: '{"a":' }, "length").chatWithTool(MESSAGES, "m", TOOL)).rejects.toThrow(
      ResponseTruncatedError,
    );
  });

  it("anthropic envia anthropic-version e openrouter envia os cabeçalhos de identificação", async () => {
    const a: Seen[] = [];
    await createProvider({ provider: "anthropic", apiKey: "k", fetch: fakeFetch(toolCall("{}"), a) }).chatWithTool(
      MESSAGES,
      "m",
      TOOL,
    );
    expect(a[0]!.headers.get("anthropic-version")).toBe("2023-06-01");

    const o: Seen[] = [];
    await createProvider({ provider: "openrouter", apiKey: "k", fetch: fakeFetch(toolCall("{}"), o) }).chatWithTool(
      MESSAGES,
      "m",
      TOOL,
    );
    expect(o[0]!.headers.get("x-title")).toBe("Deck");
  });

  it.each<ProviderName>(["ollama", "lmstudio"])("%s: json_schema estrito, sem tools, sem chave real", async (name) => {
    const seen: Seen[] = [];
    const provider = createProvider({ provider: name, fetch: fakeFetch({ content: '{"overview":"x"}' }, seen) });

    const out = await provider.chatWithTool(MESSAGES, "llama", TOOL);

    expect(out).toBe('{"overview":"x"}');
    const req = seen[0]!;
    expect(req.url).toBe(`${PROVIDER_URLS[name]}chat/completions`);
    expect(req.body.response_format.type).toBe("json_schema");
    expect(req.body.response_format.json_schema).toMatchObject({ name: TOOL.name, strict: true });
    expect(req.body.tools).toBeUndefined();
  });

  it("baseURL sobrescreve o padrão (Ollama em outra máquina)", async () => {
    const seen: Seen[] = [];
    await createProvider({
      provider: "ollama",
      baseURL: "http://192.168.0.5:11434/v1/",
      fetch: fakeFetch({ content: "{}" }, seen),
    }).chatWithTool(MESSAGES, "m", TOOL);
    expect(seen[0]!.url).toBe("http://192.168.0.5:11434/v1/chat/completions");
  });

  it("chat simples remove <think> da resposta", async () => {
    const seen: Seen[] = [];
    const provider = createProvider({
      provider: "ollama",
      fetch: fakeFetch({ content: "<think>raciocínio</think>resposta" }, seen),
    });
    expect(await provider.chat(MESSAGES, "m")).toBe("resposta");
  });

  it("timeout na segunda chamada também é definitivo: o pipeline não espera tudo de novo", async () => {
    let calls = 0;
    const slowAfterRateLimit = ((_url: unknown, init?: RequestInit) => {
      if (++calls === 1) return Promise.resolve(Response.json({ error: { message: "rate" } }, { status: 429 }));
      return new Promise((_, reject) =>
        init!.signal!.addEventListener("abort", () => reject(new DOMException("abortado", "AbortError"))),
      );
    }) as typeof fetch;
    const provider = new OpenAICompatibleProvider({
      baseURL: PROVIDER_URLS.openrouter,
      apiKey: "k",
      structuredMode: "tools",
      fetch: slowAfterRateLimit,
      retryDelayMs: 0,
      timeoutMs: 20,
    });
    await expect(provider.chat(MESSAGES, "m")).rejects.toMatchObject({ retryable: false });
    expect(calls).toBe(2);
  });

  it("tenta de novo uma vez em erro transitório (429) e falha em erro 4xx", async () => {
    let calls = 0;
    const flaky = (async () => {
      calls++;
      return calls === 1
        ? new Response('{"error":{"message":"rate"}}', { status: 429, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
    }) as typeof fetch;
    const p = createProvider({ provider: "ollama", fetch: flaky, retryDelayMs: 0 });
    expect(await p.chat(MESSAGES, "m")).toBe("ok");
    expect(calls).toBe(2);

    let calls400 = 0;
    const bad = (async () => {
      calls400++;
      return new Response('{"error":{"message":"inválido"}}', {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    await expect(
      createProvider({ provider: "ollama", fetch: bad, retryDelayMs: 0 }).chat(MESSAGES, "m"),
    ).rejects.toThrow();
    expect(calls400).toBe(1);
  });

  it("openai: streaming de structured outputs acumula o conteúdo", async () => {
    const sse =
      [
        { choices: [{ delta: { content: '{"a":' } }] },
        { choices: [{ delta: { content: "1}" }, finish_reason: "stop" }] },
      ]
        .map(
          (c) =>
            `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "m", ...c })}\n\n`,
        )
        .join("") + "data: [DONE]\n\n";
    const f = (async () =>
      new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })) as typeof fetch;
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
    const sse =
      [
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"a":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"b"}' } }] } }] },
      ]
        .map(
          (c) =>
            `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "m", ...c })}\n\n`,
        )
        .join("") + "data: [DONE]\n\n";
    const f = (async () =>
      new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })) as typeof fetch;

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

/** Servidor falso: `reject` devolve a mensagem do 400 para um pedido, ou nada para aceitar. */
function picky(reject: (body: Record<string, any>) => string | undefined, seen: Record<string, any>[]): typeof fetch {
  return (async (_input: unknown, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string);
    seen.push(body);
    const message = reject(body);
    const payload = message
      ? { error: { message } }
      : { choices: [{ finish_reason: "stop", message: { role: "assistant", content: '```json\n{"a":1}\n```' } }] };
    return new Response(JSON.stringify(payload), {
      status: message ? 400 : 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

describe("compatibilidade com modelos", () => {
  const make = (reject: Parameters<typeof picky>[0], seen: Record<string, any>[]) =>
    createProvider({ provider: "openrouter", apiKey: "k", fetch: picky(reject, seen), retryDelayMs: 0 });

  it("não envia temperature", async () => {
    const seen: Record<string, any>[] = [];
    await make(() => undefined, seen).chatWithTool(MESSAGES, "m", TOOL);
    expect(seen[0]).not.toHaveProperty("temperature");
  });

  it("sem tools: cai até o schema em texto e lembra a escolha", async () => {
    const seen: Record<string, any>[] = [];
    const provider = make((b) => (b.tools ? "tools is not supported" : undefined), seen);

    expect(await provider.chatWithTool(MESSAGES, "m", TOOL)).toBe('{"a":1}');
    expect(seen.map((b) => b.tool_choice)).toEqual(["required", "auto", undefined]);
    expect(seen[2]!.messages.at(-1).content).toContain("JSON Schema");

    await provider.chatWithTool(MESSAGES, "m", TOOL);
    expect(seen).toHaveLength(4);
  });

  it("recusa de parallel_tool_calls tira só esse parâmetro", async () => {
    const seen: Record<string, any>[] = [];
    await make(
      (b) => ("parallel_tool_calls" in b ? "Unknown parameter: parallel_tool_calls" : undefined),
      seen,
    ).chatWithTool(MESSAGES, "m", TOOL);
    expect(seen[1]!.tool_choice).toBe("required");
    expect(seen[1]).not.toHaveProperty("parallel_tool_calls");
  });

  it("modelo sem system recebe tudo como user", async () => {
    const seen: Record<string, any>[] = [];
    const reject = (b: Record<string, any>) =>
      b.messages.some((m: { role: string }) => m.role === "system") ? "System role not supported" : undefined;
    await make(reject, seen).chatWithTool(MESSAGES, "m", TOOL);
    await make(reject, seen).chat(MESSAGES, "m");
    expect(seen.at(-1)!.messages.map((m: { role: string }) => m.role)).toEqual(["user"]);
  });

  it("se tudo for recusado, lança o primeiro erro", async () => {
    const seen: Record<string, any>[] = [];
    const reject = (b: Record<string, any>) => (b.tool_choice === "required" ? "primeiro" : "depois");
    await expect(make(reject, seen).chatWithTool(MESSAGES, "m", TOOL)).rejects.toThrow("primeiro");
    expect(seen).toHaveLength(3);
  });
});

describe("recuperação de erros", () => {
  const encoder = new TextEncoder();
  const errorResponse = (status: number, message: string) => Response.json({ error: { message } }, { status });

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

  /** Responde cada pedido com `reply` e guarda os corpos em `seen`. */
  function server(reply: (body: Record<string, any>, call: number) => Response) {
    const seen: Record<string, any>[] = [];
    const fetch = (async (_input: unknown, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      seen.push(body);
      return reply(body, seen.length);
    }) as typeof globalThis.fetch;
    return { seen, fetch };
  }

  it("stream: repete a falha transitória antes do primeiro texto", async () => {
    const { seen, fetch } = server((_, call) => (call === 1 ? errorResponse(503, "fora") : streamOf(["o", "i"])));
    const partials: string[] = [];
    const provider = createProvider({ provider: "ollama", fetch, retryDelayMs: 0 });
    expect(await provider.chat(MESSAGES, "m", (p) => partials.push(p))).toBe("oi");
    expect(partials).toEqual(["o", "oi"]);
    expect(seen).toHaveLength(2);
  });

  it("stream: não repete depois de entregar texto", async () => {
    const { seen, fetch } = server(() => streamOf(["parte"], { broken: true }));
    const partials: string[] = [];
    const provider = createProvider({ provider: "ollama", fetch, retryDelayMs: 0 });
    await expect(provider.chat(MESSAGES, "m", (p) => partials.push(p))).rejects.toThrow();
    expect(partials).toEqual(["parte"]);
    expect(seen).toHaveLength(1);
  });

  it("stream: corte por tokens é erro só na saída estruturada", async () => {
    const { fetch } = server(() => streamOf(['{"a":'], { finish: "length" }));
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });
    await expect(provider.chatWithTool(MESSAGES, "m", TOOL, () => {})).rejects.toThrow(ResponseTruncatedError);
    expect(await provider.chat(MESSAGES, "m", () => {})).toBe('{"a":');
  });

  it("stream_options recusado sai do pedido e não volta para o mesmo modelo", async () => {
    const { seen, fetch } = server((body) =>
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
    const { seen, fetch } = server((body) =>
      body.response_format
        ? errorResponse(400, "response_format is not supported")
        : Response.json({ choices: [{ finish_reason: "stop", message: toolCall('{"a":null}') }] }),
    );
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });
    expect(await provider.chatWithTool(MESSAGES, "m", TOOL)).toBe('{"a":null}');
    expect(seen.map((b) => b.tool_choice)).toEqual([undefined, "required"]);
  });

  it("local: envia o schema original e a amostragem de cada tipo de chamada", async () => {
    const { seen, fetch } = server(() =>
      Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"a":null}' } }] }),
    );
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
    const fetch = (async () => {
      times.push(performance.now());
      if (times.length > 1) return Response.json({ choices: [{ message: { content: "oi" } }] });
      return Response.json({ error: { message: "limite" } }, { status: 429, headers: { "retry-after-ms": "40" } });
    }) as typeof globalThis.fetch;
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
    let calls = 0;
    const fetch = (async (_input: unknown, init?: RequestInit) => {
      calls++;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"parte"}}]}\n\n'));
          init?.signal?.addEventListener("abort", () => controller.error(init.signal!.reason));
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }) as typeof globalThis.fetch;
    const provider = new OpenAICompatibleProvider({
      baseURL: "http://localhost/v1/",
      apiKey: "k",
      structuredMode: "tools",
      timeoutMs: 30,
      retryDelayMs: 0,
      fetch,
    });
    const partials: string[] = [];
    await expect(provider.chat(MESSAGES, "m", (p) => partials.push(p))).rejects.toMatchObject({
      name: "Error",
      message: "O modelo parou de responder no meio do stream.",
      retryable: false,
    });
    expect(partials).toEqual(["parte"]);
    expect(calls).toBe(1);
  });

  it("timeout não é repetido e avisa o pipeline para não repetir", async () => {
    let calls = 0;
    const fetch = ((_input: unknown, init?: RequestInit) => {
      calls++;
      return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    }) as typeof globalThis.fetch;
    const provider = new OpenAICompatibleProvider({
      baseURL: "http://localhost/v1/",
      apiKey: "k",
      structuredMode: "tools",
      timeoutMs: 5,
      retryDelayMs: 0,
      fetch,
    });
    await expect(provider.chat(MESSAGES, "m")).rejects.toMatchObject({ retryable: false });
    expect(calls).toBe(1);
  });
});
