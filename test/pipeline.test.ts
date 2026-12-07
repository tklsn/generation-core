import { describe, expect, it } from "vitest";
import {
  DOCUMENT_STEPS,
  IncompleteResponseError,
  MissingModelError,
  MockProvider,
  createState,
  getToolDefinition,
  retryArtifact,
  runPipeline,
} from "../src/index.js";
import { fastOpts, systemOf as system, toolName, validFor } from "./helpers.js";

const DOC_TOOLS = DOCUMENT_STEPS.map((s) => getToolDefinition(s.promptRef)!.name);
const names = (p: MockProvider) => p.calls.map(toolName);

const newState = (language = "pt-BR") =>
  createState({ title: "T", prompt: "PROMPT-ORIGINAL", language, provider: "mock", model: "m" });

describe("sequência completa", () => {
  it("gera os 5 documentos em ordem, depois épicos, e BDD + histórias por épico", async () => {
    const provider = new MockProvider();
    const state = await runPipeline(newState(), fastOpts(provider));

    const n = names(provider);
    expect(n.slice(0, 5)).toEqual(DOC_TOOLS); // documentos, na ordem
    expect(n[5]).toBe("create_epics");
    // 1 épico de exemplo, com 1 chamada de BDD e 1 de histórias
    expect(n.slice(6).sort()).toEqual([getToolDefinition("sofia:starter:map-bdd")!.name, "create_user_stories"].sort());

    expect(Object.keys(state.documents)).toEqual(DOCUMENT_STEPS.map((s) => s.kind));
    expect(state.status).toMatchObject({ expandedPrompt: "SUCCESS", projectArchitecture: "SUCCESS", epics: "SUCCESS" });
    expect(state.epics).toHaveLength(1);
    expect(state.epics[0]!.status).toEqual({ bdd: "SUCCESS", userStories: "SUCCESS" });
    expect(state.epics[0]!.userStories[0]!.id).toBeTruthy();
    expect(state.epics[0]!.bdd).toBeTruthy();
    expect(state.errors).toEqual({});
  });

  it("passa o idioma de saída como instrução em todos os passos", async () => {
    const provider = new MockProvider();
    await runPipeline(newState("en"), fastOpts(provider));
    expect(provider.calls.length).toBeGreaterThan(5);
    for (const c of provider.calls) {
      expect(system(c)).toContain("no seguinte idioma: en");
    }
  });

  it("sem modelo, lança MissingModelError", async () => {
    const state = createState({ title: "T", prompt: "p" });
    await expect(runPipeline(state, { provider: new MockProvider() })).rejects.toThrow(MissingModelError);
  });

  it("avisa progresso e mudanças de estado", async () => {
    const seen: string[] = [];
    let changes = 0;
    await runPipeline(newState(), {
      ...fastOpts(new MockProvider()),
      onProgress: (kind) => seen.push(kind),
      onChange: () => changes++,
    });
    expect(new Set(seen)).toEqual(new Set([...DOCUMENT_STEPS.map((s) => s.kind), "epics", "bdd", "userStories"]));
    expect(changes).toBeGreaterThan(10);
  });
});

describe("modo de contexto (D4)", () => {
  async function systemOfStep(mode: "accumulated" | "previous", stepIndex: number) {
    // cada documento devolve um marcador único que aparece no contexto dos passos seguintes
    const provider = new MockProvider((call) => {
      const i = DOC_TOOLS.indexOf(call.tool!.name);
      return validFor(call, i >= 0 ? { marca: `MARCA-${i}` } : {});
    });
    await runPipeline(newState(), { ...fastOpts(provider), contextMode: mode });
    return system(provider.calls[stepIndex]!);
  }

  it("accumulated: o plano (passo 3) vê o prompt e os documentos anteriores", async () => {
    const text = await systemOfStep("accumulated", 2);
    expect(text).toContain("PROMPT-ORIGINAL");
    expect(text).toContain("MARCA-0");
    expect(text).toContain("MARCA-1");
  });

  it("previous: o plano (passo 3) vê só o documento anterior", async () => {
    const text = await systemOfStep("previous", 2);
    expect(text).not.toContain("PROMPT-ORIGINAL");
    expect(text).not.toContain("MARCA-0");
    expect(text).toContain("MARCA-1");
  });

  it("previous: os épicos partem só do contexto ampliado; accumulated: do prompt + todos", async () => {
    const prev = await systemOfStep("previous", 5);
    expect(prev).toContain("MARCA-0");
    expect(prev).not.toContain("MARCA-4");
    const acc = await systemOfStep("accumulated", 5);
    expect(acc).toContain("PROMPT-ORIGINAL");
    expect(acc).toContain("MARCA-4");
  });
});

describe("falha e retentativa", () => {
  /** Falha sempre que a tool pedida for `failOn`, enquanto `failing.on` for true. */
  function flaky(failOn: string) {
    const failing = { on: true };
    const provider = new MockProvider((call) => {
      if (failing.on && call.tool!.name === failOn) throw new Error("boom");
      return validFor(call);
    });
    return { provider, failing };
  }

  it("falha no passo N: tenta 1 + 2 vezes, marca FAILURE, guarda o erro e para", async () => {
    const { provider } = flaky(DOC_TOOLS[2]!); // plano
    const state = await runPipeline(newState(), fastOpts(provider));

    expect(state.status).toMatchObject({
      expandedPrompt: "SUCCESS",
      requirementDocument: "SUCCESS",
      projectPlan: "FAILURE",
    });
    expect(state.errors.projectPlan).toBe("boom");
    expect(state.documents.projectPlan).toBeUndefined(); // sem resultado parcial
    expect(state.documents.projectScope).toBeUndefined(); // não seguiu
    expect(names(provider).filter((n) => n === DOC_TOOLS[2])).toHaveLength(3);
    expect(state.epics).toEqual([]);
  });

  it("retryArtifact refaz só o que falhou e reaproveita os documentos anteriores", async () => {
    const { provider, failing } = flaky(DOC_TOOLS[2]!);
    const state = await runPipeline(newState(), fastOpts(provider));
    const before = { ...state.documents };
    const callsBefore = provider.calls.length;

    failing.on = false;
    await retryArtifact(state, fastOpts(provider), "projectPlan");

    const after = names(provider).slice(callsBefore);
    expect(after[0]).toBe(DOC_TOOLS[2]); // começou do plano, não do contexto ampliado
    expect(after).not.toContain(DOC_TOOLS[0]);
    expect(after).not.toContain(DOC_TOOLS[1]);
    expect(state.documents.expandedPrompt).toBe(before.expandedPrompt);
    expect(state.documents.requirementDocument).toBe(before.requirementDocument);
    expect(state.status.projectArchitecture).toBe("SUCCESS");
    expect(state.epics).toHaveLength(1);
    expect(state.errors).toEqual({});
  });

  it("refazer um documento invalida os seguintes e os épicos", async () => {
    const provider = new MockProvider();
    const state = await runPipeline(newState(), fastOpts(provider));
    const oldEpicId = state.epics[0]!.id;
    const callsBefore = provider.calls.length;

    await retryArtifact(state, fastOpts(provider), "requirementDocument");

    const after = names(provider).slice(callsBefore);
    expect(after.slice(0, 4)).toEqual(DOC_TOOLS.slice(1)); // requisitos → arquitetura
    expect(after).not.toContain(DOC_TOOLS[0]);
    expect(after).toContain("create_epics");
    expect(state.epics[0]!.id).not.toBe(oldEpicId); // épicos novos
  });

  it("troca de provedor na retentativa: o novo provedor assume, o antigo não é mais chamado", async () => {
    const bad = flaky(DOC_TOOLS[1]!).provider;
    const state = await runPipeline(newState(), fastOpts(bad));
    expect(state.status.requirementDocument).toBe("FAILURE");
    const badCalls = bad.calls.length;

    const good = new MockProvider(undefined, "outro");
    await retryArtifact(state, fastOpts(good), "requirementDocument");

    expect(bad.calls).toHaveLength(badCalls);
    expect(good.calls.length).toBeGreaterThan(0);
    expect(good.calls[0]!.tool!.name).toBe(DOC_TOOLS[1]);
    expect(state.status.epics).toBe("SUCCESS");
  });

  it("falha num épico não impede os outros nem os documentos", async () => {
    const provider = new MockProvider((call) => {
      if (call.tool!.name === "create_epics") {
        return JSON.stringify({
          epics: [
            { name: "A", description: "épico A", features: ["f"] },
            { name: "B", description: "épico B", features: ["f"] },
          ],
        });
      }
      if (call.tool!.name === "create_user_stories" && call.messages[0]!.content.includes("épico A")) {
        throw new Error("falha só no A");
      }
      return validFor(call);
    });
    const state = await runPipeline(newState(), fastOpts(provider));
    const [a, b] = state.epics;
    expect(a!.status.userStories).toBe("FAILURE");
    expect(a!.status.bdd).toBe("SUCCESS");
    expect(b!.status).toEqual({ bdd: "SUCCESS", userStories: "SUCCESS" });
    expect(state.errors[`userStories:${a!.id}`]).toBe("falha só no A");

    // refaz só as histórias do épico A
    const callsBefore = provider.calls.length;
    const fixed = new MockProvider();
    await retryArtifact(state, fastOpts(fixed), "userStories", a!.id);
    expect(fixed.calls).toHaveLength(1);
    expect(callsBefore).toBeGreaterThan(0);
    expect(a!.status.userStories).toBe("SUCCESS");
  });

  it("documento com JSON incompleto é rejeitado (IncompleteResponseError) e tentado de novo", async () => {
    let n = 0;
    const provider = new MockProvider((call) => {
      if (call.tool!.name === DOC_TOOLS[0] && n++ === 0) return "{}"; // sem campos obrigatórios
      return validFor(call);
    });
    const state = await runPipeline(newState(), fastOpts(provider));
    expect(state.status.expandedPrompt).toBe("SUCCESS");
    expect(names(provider).filter((x) => x === DOC_TOOLS[0])).toHaveLength(2);
  });

  it("IncompleteResponseError diz qual campo faltou e guarda um trecho da resposta", async () => {
    const provider = new MockProvider((call) => (call.tool!.name === DOC_TOOLS[0] ? '{"x":1}' : validFor(call)));
    const attempts: { attempt: number; willRetry: boolean; error: unknown }[] = [];
    const state = await runPipeline(newState(), { ...fastOpts(provider), onError: (i) => attempts.push(i) });
    expect(state.errors.expandedPrompt).toMatch(/campo ".+" vazio ou ausente/);
    expect(attempts.map((a) => [a.attempt, a.willRetry])).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
    expect((attempts[0]!.error as IncompleteResponseError).snippet).toBe('{"x":1}');
  });

  it("JSON de épicos sem a lista gera erro claro, não TypeError", async () => {
    const provider = new MockProvider((call) => (call.tool!.name === "create_epics" ? '{"outra":[]}' : validFor(call)));
    const state = await runPipeline(newState(), fastOpts(provider));
    expect(state.errors.epics).toMatch(/campo "epics" ausente/);
  });

  it("apaga erro velho de passo que já está em SUCCESS", async () => {
    const state = await runPipeline(newState(), fastOpts(new MockProvider()));
    state.errors.requirementDocument = "erro antigo";
    state.errors[`bdd:${state.epics[0]!.id}`] = "erro antigo";
    await runPipeline(state, fastOpts(new MockProvider()));
    expect(state.errors).toEqual({});
  });

  it("onError que lança não derruba o pipeline", async () => {
    const provider = new MockProvider((call) => (call.tool!.name === DOC_TOOLS[0] ? "  " : validFor(call)));
    const state = await runPipeline(newState(), {
      ...fastOpts(provider),
      onError: () => {
        throw new Error("callback ruim");
      },
    });
    expect(state.status.expandedPrompt).toBe("FAILURE");
  });

  it("resposta vazia conta como falha", async () => {
    const provider = new MockProvider((call) => (call.tool!.name === DOC_TOOLS[0] ? "  " : validFor(call)));
    const state = await runPipeline(newState(), fastOpts(provider));
    expect(state.status.expandedPrompt).toBe("FAILURE");
    expect(state.errors.expandedPrompt).toMatch(/vazia/i);
  });
});
