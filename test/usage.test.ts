import { describe, expect, it } from "vitest";
import {
  createProvider,
  createState,
  exportProject,
  importProject,
  MockProvider,
  runPipeline,
  type Usage,
} from "../src/index.js";

const MESSAGES = [{ role: "user" as const, content: "oi" }];
const USAGE = { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 };

describe("contagem de tokens", () => {
  it("lê os tokens em stream e sem stream", async () => {
    const bodies: Record<string, any>[] = [];
    const provider = createProvider({
      provider: "openai",
      apiKey: "k",
      fetch: (async (_: unknown, init?: RequestInit) => {
        const body = JSON.parse(init?.body as string);
        bodies.push(body);
        const message = { role: "assistant", content: "olá" };
        if (!body.stream) {
          return Response.json({ choices: [{ index: 0, finish_reason: "stop", message }], usage: USAGE });
        }
        const chunks = [{ choices: [{ index: 0, delta: message }] }, { choices: [], usage: USAGE }];
        const sse = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
        return new Response(sse, { headers: { "content-type": "text/event-stream" } });
      }) as typeof fetch,
    });
    const seen: Usage[] = [];

    await provider.chat(MESSAGES, "m", undefined, (u) => seen.push(u));
    await provider.chat(
      MESSAGES,
      "m",
      () => {},
      (u) => seen.push(u),
    );

    expect(seen).toEqual([
      { inputTokens: 7, outputTokens: 3 },
      { inputTokens: 7, outputTokens: 3 },
    ]);
    expect(bodies[1]!.stream_options).toEqual({ include_usage: true });
  });

  it("o pipeline soma no estado e o export preserva", async () => {
    const mock = new MockProvider();
    const chatWithTool = mock.chatWithTool.bind(mock);
    mock.chatWithStructuredOutput = undefined as never;
    mock.chatWithTool = (messages, model, tool, onChunk, onUsage?: (u: Usage) => void) => {
      onUsage?.({ inputTokens: 10, outputTokens: 2 });
      return chatWithTool(messages, model, tool, onChunk);
    };

    const state = await runPipeline(createState({ title: "t", prompt: "p", model: "m" }), { provider: mock });

    const calls = mock.calls.length;
    expect(state.usage).toEqual({ inputTokens: 10 * calls, outputTokens: 2 * calls });
    expect(importProject(exportProject(state)).usage).toEqual(state.usage);
  });
});
