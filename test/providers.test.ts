import { describe, expect, it } from "vitest";
import { createProvider, getToolDefinition, PROVIDER_URLS, type ProviderName } from "../src/index.js";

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
      body: JSON.parse(String(init?.body)),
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
  it.each<ProviderName>(["openai", "anthropic", "openrouter"])(
    "%s: function calling obrigatório, URL e chave corretas",
    async (name) => {
      const seen: Seen[] = [];
      const provider = createProvider({ provider: name, apiKey: "chave-de-teste", fetch: fakeFetch(toolCall('{"ok":1}'), seen) });

      const out = await provider.chatWithTool(MESSAGES, "openai/gpt-x", TOOL);

      expect(out).toBe('{"ok":1}');
      const req = seen[0]!;
      expect(req.url).toBe(`${PROVIDER_URLS[name]}chat/completions`);
      expect(req.headers.get("authorization")).toBe("Bearer chave-de-teste");
      expect(req.body.tool_choice).toBe("required");
      expect(req.body.tools[0].function.name).toBe(TOOL.name);
      expect(req.body.response_format).toBeUndefined();
      // o modelo "openai/..." só é normalizado no OpenAI
      expect(req.body.model).toBe(name === "openai" ? "gpt-x" : "openai/gpt-x");
      // acrescenta a mensagem `user` que alguns templates exigem
      expect(req.body.messages.at(-1).role).toBe("user");
    },
  );

  it("anthropic envia anthropic-version e openrouter envia os cabeçalhos de identificação", async () => {
    const a: Seen[] = [];
    await createProvider({ provider: "anthropic", apiKey: "k", fetch: fakeFetch(toolCall("{}"), a) }).chatWithTool(MESSAGES, "m", TOOL);
    expect(a[0]!.headers.get("anthropic-version")).toBe("2023-06-01");

    const o: Seen[] = [];
    await createProvider({ provider: "openrouter", apiKey: "k", fetch: fakeFetch(toolCall("{}"), o) }).chatWithTool(MESSAGES, "m", TOOL);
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
    const provider = createProvider({ provider: "ollama", fetch: fakeFetch({ content: "<think>raciocínio</think>resposta" }, seen) });
    expect(await provider.chat(MESSAGES, "m")).toBe("resposta");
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
      return new Response('{"error":{"message":"inválido"}}', { status: 400, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    await expect(createProvider({ provider: "ollama", fetch: bad, retryDelayMs: 0 }).chat(MESSAGES, "m")).rejects.toThrow();
    expect(calls400).toBe(1);
  });

  it("streaming: acumula os pedaços e entrega o texto parcial", async () => {
    const sse = [
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"a":' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"b"}' } }] } }] },
    ]
      .map((c) => `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "m", ...c })}\n\n`)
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
    expect(out).toBe('{"a":"b"}');
    expect(partials).toEqual(['{"a":', '{"a":"b"}']);
  });
});
