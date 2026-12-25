import { describe, expect, it } from "vitest";
import { createProvider, createState, type MockCall, MockProvider, runPipeline } from "../src/index.js";
import { epic, epicsReply, fastOpts, httpError, systemOf, toolName, validFor } from "./helpers.js";

const EPICS = ["Alfa", "Beta", "Gama", "Delta"];
const BDD = "generate_bdd_scenarios";
const STORIES = "create_user_stories";

const newState = () => createState({ title: "T", prompt: "P", model: "m" });
const epicOf = (call: MockCall) => EPICS.find((name) => systemOf(call).includes(`épico ${name}`));

/** Provedor com 4 épicos e resposta demorada; anota o início e o fim de cada chamada. */
function slowProvider(respond: (call: MockCall) => string = validFor) {
  const events: string[] = [];
  let active = 0;
  const seen = { max: 0, maxInProject: 0 };
  const provider = new MockProvider(async (call) => {
    const name = toolName(call);
    const label = `${name}:${epicOf(call) ?? ""}`;
    active++;
    seen.max = Math.max(seen.max, active);
    if (name !== BDD && name !== STORIES) seen.maxInProject = Math.max(seen.maxInProject, active);
    events.push(`início ${label}`);
    await new Promise((r) => setTimeout(r, 3));
    active--;
    events.push(`fim ${label}`);
    if (name === "create_epics") return epicsReply(...EPICS.map((name) => epic(name)));
    return respond(call);
  });
  return { provider, events, seen };
}

describe("concurrency", () => {
  it("por padrão roda um passo por vez, com todo o BDD antes das histórias", async () => {
    const { provider, seen } = slowProvider();
    await runPipeline(newState(), fastOpts(provider));
    expect(seen.max).toBe(1);
    expect(provider.calls.slice(6).map(toolName)).toEqual([...EPICS.map(() => BDD), ...EPICS.map(() => STORIES)]);
  });

  it("roda épicos em paralelo até o limite; documentos e épicos seguem em série", async () => {
    const { provider, seen } = slowProvider();
    const state = await runPipeline(newState(), { ...fastOpts(provider), concurrency: 3 });
    expect(seen).toEqual({ max: 3, maxInProject: 1 });
    expect(provider.calls).toHaveLength(6 + 2 * EPICS.length);
    expect(state.epics.map((e) => [e.name, e.status])).toEqual(
      EPICS.map((name) => [name, { bdd: "SUCCESS", userStories: "SUCCESS" }]),
    );
  });

  it("as histórias esperam o BDD do mesmo épico, mesmo com vagas sobrando", async () => {
    const { provider, events } = slowProvider();
    await runPipeline(newState(), { ...fastOpts(provider), concurrency: 20 });
    for (const epic of EPICS)
      expect(events.indexOf(`início ${STORIES}:${epic}`)).toBeGreaterThan(events.indexOf(`fim ${BDD}:${epic}`));
  });

  it("falha em um épico não atrapalha os outros", async () => {
    const { provider } = slowProvider((call) => {
      if (toolName(call) === BDD && epicOf(call) === "Beta") throw httpError(400, "ruim");
      return validFor(call);
    });
    const state = await runPipeline(newState(), { ...fastOpts(provider), concurrency: 4 });
    expect(state.epics.map((e) => e.status.bdd)).toEqual(["SUCCESS", "FAILURE", "SUCCESS", "SUCCESS"]);
    expect(state.epics.map((e) => e.status.userStories)).toEqual(["SUCCESS", undefined, "SUCCESS", "SUCCESS"]);
    expect(Object.keys(state.errors)).toEqual([`bdd:${state.epics[1]!.id}`]);
  });

  it("histórias que ficaram sem o BDD saem na execução seguinte, com ele no contexto", async () => {
    let fail = true;
    const { provider } = slowProvider((call) => {
      if (fail && toolName(call) === BDD && epicOf(call) === "Beta") throw httpError(400, "ruim");
      return validFor(call, toolName(call) === BDD ? { marca: "MARCA-BDD" } : {});
    });
    const state = await runPipeline(newState(), fastOpts(provider));
    fail = false;
    const before = provider.calls.length;
    await runPipeline(state, fastOpts(provider));
    const resumed = provider.calls.slice(before);
    expect(resumed.map(toolName)).toEqual([BDD, STORIES]);
    expect(systemOf(resumed[1]!)).toContain("MARCA-BDD");
  });

  it('no contexto "previous" as histórias não usam o BDD, então não dependem dele', async () => {
    const { provider } = slowProvider((call) => {
      if (toolName(call) === BDD) throw httpError(400, "ruim");
      return validFor(call);
    });
    const state = await runPipeline(newState(), { ...fastOpts(provider), contextMode: "previous" });
    expect(state.epics.map((e) => e.status)).toEqual(EPICS.map(() => ({ bdd: "FAILURE", userStories: "SUCCESS" })));
  });

  it("se onChange lança, para e só devolve o erro quando nada mais está rodando", async () => {
    const { provider, events } = slowProvider();
    const state = newState();
    const onChange = () => {
      if (state.epics.some((e) => e.status.bdd === "SUCCESS")) throw new Error("disco cheio");
    };
    await expect(runPipeline(state, { ...fastOpts(provider), concurrency: 2, onChange })).rejects.toThrow(
      "disco cheio",
    );
    const count = events.length;
    expect(events.filter((e) => e.startsWith("início"))).toHaveLength(count / 2);
    await new Promise((r) => setTimeout(r, 15));
    expect(events).toHaveLength(count);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity])("recusa concurrency = %s", async (concurrency) => {
    const provider = new MockProvider();
    await expect(runPipeline(newState(), { ...fastOpts(provider), concurrency })).rejects.toThrow(RangeError);
    expect(provider.calls).toHaveLength(0);
  });
});

describe("pedidos simultâneos no provedor", () => {
  it("os dois se adaptam quando o servidor recusa a mesma parte", async () => {
    const provider = createProvider({
      provider: "anthropic",
      apiKey: "k",
      fetch: (async (_url: unknown, init?: RequestInit) => {
        const { messages } = JSON.parse(init!.body as string) as { messages: { role: string }[] };
        const rejected = messages.some((m) => m.role === "system");
        const body = rejected
          ? { error: { message: "system role not supported" } }
          : { choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "oi" } }] };
        return Response.json(body, { status: rejected ? 400 : 200 });
      }) as typeof fetch,
    });
    const ask = () => provider.chat([{ role: "system", content: "s" }], "m");
    await expect(Promise.all([ask(), ask()])).resolves.toEqual(["oi", "oi"]);
  });
});
