import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createProvider, generateArtifact, MockProvider, runPipeline } from "../src/index.js";
import {
  BDD,
  fakeFetch,
  fastOpts,
  httpError,
  mockEpics,
  newState,
  STORIES,
  toolName,
  toolNames,
  validFor,
} from "./helpers.js";

/** Provedor que cancela a geração ao receber a chamada da tool `name`. */
function cancelAt(name: string, controller: AbortController) {
  return mockEpics(["A", "B", "C"], (call) => {
    if (toolName(call) !== name) return validFor(call);
    controller.abort();
    throw new Error("conexão encerrada");
  });
}

describe("cancelamento do pipeline", () => {
  it("devolve o estado com o passo em PENDING, sem erro nem retentativa, e retoma dali", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const provider = cancelAt("generate_project_plan_section", controller);
    const state = await runPipeline(newState(), { ...fastOpts(provider), signal: controller.signal, onError });

    expect(state.status).toEqual({
      expandedPrompt: "SUCCESS",
      requirementDocument: "SUCCESS",
      projectPlan: "PENDING",
    });
    expect(state.errors).toEqual({});
    expect(onError).not.toHaveBeenCalled();
    expect(provider.calls).toHaveLength(3);

    const resumed = new MockProvider();
    await runPipeline(state, fastOpts(resumed));
    expect(toolName(resumed.calls[0]!)).toBe("generate_project_plan_section");
    expect(state.status.projectPlan).toBe("SUCCESS");
  });

  it("com épicos em paralelo, nenhum passo novo começa", async () => {
    const controller = new AbortController();
    const provider = cancelAt(BDD, controller);
    const state = await runPipeline(newState(), {
      ...fastOpts(provider),
      signal: controller.signal,
      concurrency: 2,
    });
    expect(toolNames(provider)).not.toContain(STORIES);
    expect(state.epics.map((e) => e.status.bdd)).not.toContain("DOING");
    expect(state.errors).toEqual({});
  });

  it("cancelar durante a espera entre tentativas não aguarda o tempo todo", async () => {
    const controller = new AbortController();
    const provider = new MockProvider(() => {
      throw httpError(500);
    });
    const onError = () => setTimeout(() => controller.abort(), 5);
    const options = { ...fastOpts(provider), retryDelayMs: 60_000, signal: controller.signal, onError };
    const state = await runPipeline(newState(), options);
    expect(provider.calls).toHaveLength(1);
    expect(state.status.expandedPrompt).toBe("PENDING");
  });

  it("já cancelado, não chama o modelo nem altera o estado", async () => {
    const provider = new MockProvider();
    const state = await runPipeline(newState(), { ...fastOpts(provider), signal: AbortSignal.abort() });
    expect(provider.calls).toHaveLength(0);
    expect(state.status).toEqual({});
  });
});

it("generateArtifact cancelado lança o motivo do cancelamento", async () => {
  const controller = new AbortController();
  const provider = new MockProvider(() => {
    controller.abort(new Error("usuário desistiu"));
    throw new Error("conexão encerrada");
  });
  const request = {
    ...fastOpts(provider),
    promptRef: "sofia:starter:epic-map",
    schema: z.object({ a: z.string() }),
    context: "C",
    signal: controller.signal,
  };
  await expect(generateArtifact(request)).rejects.toThrow("usuário desistiu");
  expect(provider.calls).toHaveLength(1);
});

describe("cancelamento no provedor", () => {
  const messages = [{ role: "user" as const, content: "oi" }];

  it("corta o stream no meio, em vez de aceitar a resposta pela metade", async () => {
    const controller = new AbortController();
    let closed = false;
    const fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = new ReadableStream({
        start(stream) {
          const chunk = JSON.stringify({ choices: [{ index: 0, delta: { content: "metade" } }] });
          stream.enqueue(new TextEncoder().encode(`data: ${chunk}\n\n`));
          init!.signal!.addEventListener("abort", () => {
            closed = true;
            stream.error(new DOMException("cancelado", "AbortError"));
          });
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }) as typeof globalThis.fetch;
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });

    const answer = provider.chat(messages, "m", () => controller.abort(), undefined, controller.signal);
    await expect(answer).rejects.toMatchObject({ name: "AbortError" });
    expect(closed).toBe(true);
  });

  it("não repete o pedido se o cancelamento chega durante a espera de um 429", async () => {
    const controller = new AbortController();
    const { fetch, bodies } = fakeFetch(() => {
      setTimeout(() => controller.abort(), 5);
      return Response.json({ error: { message: "limite" } }, { status: 429, headers: { "retry-after": "30" } });
    });
    const provider = createProvider({ provider: "openai", apiKey: "k", fetch });
    await expect(provider.chat(messages, "m", undefined, undefined, controller.signal)).rejects.toThrow();
    expect(bodies).toHaveLength(1);
  });
});
