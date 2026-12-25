import { describe, expect, it } from "vitest";
import {
  DOCUMENT_STEPS,
  IncompleteResponseError,
  MissingModelError,
  type MockCall,
  MockProvider,
  ResponseTruncatedError,
  createState,
  getToolDefinition,
  retryArtifact,
  runPipeline,
} from "../src/index.js";
import { fastOpts, stepOrRepair, systemOf as system, toolName, validFor } from "./helpers.js";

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
    // Reparo progressivo: o passo não é refeito inteiro; só os campos que faltavam são pedidos de novo.
    expect(names(provider).filter((x) => x === DOC_TOOLS[0])).toHaveLength(1);
    expect(names(provider).filter((x) => x === "corrigir_trecho").length).toBeGreaterThan(0);
    expect(state.documents.expandedPrompt!.overview).toBeTruthy();
  });

  it("IncompleteResponseError diz qual campo faltou e guarda um trecho da resposta", async () => {
    const provider = new MockProvider((call) => (stepOrRepair(call, DOC_TOOLS[0]!) ? '{"x":1}' : validFor(call)));
    const attempts: { attempt: number; willRetry: boolean; error: unknown }[] = [];
    const state = await runPipeline(newState(), { ...fastOpts(provider), onError: (i) => attempts.push(i) });
    expect(state.errors.expandedPrompt).toMatch(/campo ".+" (vazio|ausente)/);
    expect(attempts.map((a) => [a.attempt, a.willRetry])).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
    expect((attempts[0]!.error as IncompleteResponseError).snippet).toBe('{"x":1}');
  });

  it("JSON de épicos sem a lista gera erro claro, não TypeError", async () => {
    const provider = new MockProvider((call) => (stepOrRepair(call, "create_epics") ? '{"outra":[]}' : validFor(call)));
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

describe("validação e ordem", () => {
  const run = (handler: ConstructorParameters<typeof MockProvider>[0]) =>
    runPipeline(newState(), fastOpts(new MockProvider(handler)));

  it("as histórias recebem o BDD do épico", async () => {
    const provider = new MockProvider((call) =>
      validFor(call, call.tool!.name === "generate_bdd_scenarios" ? { marca: "MARCA-BDD" } : {}),
    );
    await runPipeline(newState(), fastOpts(provider));
    const stories = provider.calls.find((c) => c.tool!.name === "create_user_stories")!;
    expect(system(stories)).toContain("MARCA-BDD");
  });

  it.each(['{"epics":[]}', '{"epics":[{"description":"sem nome"}]}'])("rejeita épicos %s", async (answer) => {
    const state = await run((call) => (stepOrRepair(call, "create_epics") ? answer : validFor(call)));
    expect(state.status.epics).toBe("FAILURE");
  });

  it("rejeita BDD que não é o JSON pedido", async () => {
    const state = await run((call) => (call.tool!.name === "generate_bdd_scenarios" ? "não sei" : validFor(call)));
    expect(state.epics[0]!.status.bdd).toBe("FAILURE");
  });

  it("salva só o JSON quando vem texto em volta", async () => {
    const state = await run((call) => "Claro!\n```json\n" + validFor(call) + "\n```");
    expect(state.documents.expandedPrompt).toMatchObject({ overview: expect.any(String) });
  });

  it("retoma um passo salvo em DOING", async () => {
    const state = newState();
    state.status.expandedPrompt = "DOING";
    await runPipeline(state, fastOpts(new MockProvider()));
    expect(state.status.expandedPrompt).toBe("SUCCESS");
  });

  it("falha do onChange não refaz a chamada ao modelo", async () => {
    const provider = new MockProvider();
    const onChange = (s: { status: { expandedPrompt?: string } }) => {
      if (s.status.expandedPrompt === "SUCCESS") throw new Error("disco cheio");
    };
    await expect(runPipeline(newState(), { ...fastOpts(provider), onChange })).rejects.toThrow("disco cheio");
    expect(provider.calls).toHaveLength(1);
  });

  it.each([
    [{ status: 401 }, 1],
    [{ retryable: false }, 1],
    [{ status: 429 }, 3],
  ])("erro %o é tentado %i vez(es)", async (extra, times) => {
    const provider = new MockProvider(() => {
      throw Object.assign(new Error("x"), extra);
    });
    await runPipeline(newState(), fastOpts(provider));
    expect(provider.calls).toHaveLength(times);
  });
});

describe("perfil compact (modelo pequeno)", () => {
  const compact = (provider: MockProvider) => ({ ...fastOpts(provider), profile: "compact" as const });
  const fieldOf = (call: MockCall) => Object.keys(call.tool!.parameters!.properties as object).join();
  const callsOf = (provider: MockProvider, name: string) => provider.calls.filter((c) => c.tool!.name === name);

  it("pede um campo por vez, com o prompt do passo e o que já foi preenchido", async () => {
    const provider = new MockProvider();
    const state = await runPipeline(newState(), { ...compact(provider), extraContext: "DECISÃO-X" });

    expect(state.errors).toEqual({});
    expect(state.epics[0]!.status).toEqual({ bdd: "SUCCESS", userStories: "SUCCESS" });
    const calls = callsOf(provider, "expand_project_description");
    expect(calls.map(fieldOf)).toEqual(["overview", "features", "features", "flows", "suggestions"]);
    for (const call of calls) {
      expect(system(call)).toContain("PROMPT-ORIGINAL");
      expect(system(call)).toContain("DECISÃO-X");
    }
    expect(calls[0]!.messages.at(-1)!.content).not.toContain("Já preenchido");
    expect(calls[1]!.messages.at(-1)!.content).toContain('Já preenchido: {"overview"');
  });

  it("cada passo recebe só o artefato anterior, a menos que o app peça todos", async () => {
    const epicsPrompt = async (contextMode?: "accumulated") => {
      const provider = new MockProvider();
      await runPipeline(newState(), { ...compact(provider), contextMode });
      return system(callsOf(provider, "create_epics")[0]!);
    };
    expect(await epicsPrompt()).not.toContain("PROMPT-ORIGINAL");
    expect(await epicsPrompt("accumulated")).toContain("PROMPT-ORIGINAL");
  });

  it("campo ilegível é pedido de novo sozinho, sem refazer os outros", async () => {
    const provider = new MockProvider((call) =>
      call.tool!.name === "expand_project_description" && fieldOf(call) === "flows" ? "não é JSON" : validFor(call),
    );
    const state = await runPipeline(newState(), compact(provider));

    expect(state.errors).toEqual({});
    expect(state.documents.expandedPrompt!.flows).toHaveLength(1);
    expect(callsOf(provider, "expand_project_description")).toHaveLength(5);
    const repairs = callsOf(provider, "corrigir_trecho");
    expect(repairs).toHaveLength(1);
    expect(repairs[0]!.messages.at(-1)!.content).toContain("«flows»");
  });

  it("campo cortado pelo limite é refeito mais curto, sem perder os anteriores", async () => {
    let cut = false;
    const provider = new MockProvider((call) => {
      if (fieldOf(call) !== "flows" || cut) return validFor(call);
      cut = true;
      throw new ResponseTruncatedError();
    });
    const state = await runPipeline(newState(), compact(provider));

    expect(state.errors).toEqual({});
    const calls = callsOf(provider, "expand_project_description");
    expect(calls.map(fieldOf)).toEqual(["overview", "features", "features", "flows", "flows", "suggestions"]);
    expect(calls[4]!.messages.at(-1)!.content).toContain("mais curtos");
  });

  const epic = (name: string) => ({ name, description: `sobre ${name}`, features: ["f"] });
  const epicNames = async (second: () => string) => {
    let asked = 0;
    const provider = new MockProvider((call) => {
      if (call.tool!.name !== "create_epics") return validFor(call);
      return asked++ === 0 ? JSON.stringify({ epics: [epic("Vendas"), epic("Entrega")] }) : second();
    });
    const state = await runPipeline(newState(), compact(provider));
    expect(state.errors).toEqual({});
    const request = callsOf(provider, "create_epics")[1]!.messages.at(-1)!.content;
    expect(request).toContain('["Vendas","Entrega"]');
    return state.epics.map((e) => e.name);
  };

  it("pergunta o que faltou na lista de épicos e soma só o que é novo", async () => {
    const names = await epicNames(() => JSON.stringify({ epics: [epic("entrega "), epic("Pagamento")] }));
    expect(names).toEqual(["Vendas", "Entrega", "Pagamento"]);
  });

  it.each([
    ["ilegível", () => "não é JSON"],
    [
      "cortada",
      () => {
        throw new ResponseTruncatedError();
      },
    ],
  ])("segunda resposta %s mantém a lista que já existe", async (_, second) => {
    expect(await epicNames(second)).toEqual(["Vendas", "Entrega"]);
  });

  it("erro do provedor interrompe o passo em vez de virar campo ausente", async () => {
    const provider = new MockProvider(() => {
      throw Object.assign(new Error("chave inválida"), { status: 401 });
    });
    const state = await runPipeline(newState(), compact(provider));
    expect(state.errors).toEqual({ expandedPrompt: "chave inválida" });
    expect(provider.calls).toHaveLength(1);
  });
});

describe("resposta com molde copiado", () => {
  it("reenvia ao modelo o motivo quando a resposta tem molde copiado", async () => {
    let first = true;
    const provider = new MockProvider((call) => {
      if (first && call.tool!.name === "create_epics") {
        first = false;
        return JSON.stringify({ epics: [{ name: "benefício", description: "d", features: ["f"] }] });
      }
      return validFor(call);
    });
    const state = await runPipeline(newState(), fastOpts(provider));
    expect(state.status.epics).toBe("SUCCESS");
    // Reparo progressivo: só o item com o molde copiado é refeito, e o pedido diz o motivo.
    const fix = provider.calls.find((c) => c.tool?.name === "corrigir_trecho")!;
    expect(fix.messages.at(-1)!.content).toContain("repete o molde");
  });
});

describe("filtro de molde copiado", () => {
  it("só rejeita o texto inteiro entre colchetes, não texto que começa com um prefixo entre colchetes", async () => {
    const { findJunk } = await import("../src/json.js");
    expect(findJunk(["<condição>", "[Descrição]"])).toHaveLength(2);
    expect(findJunk(["[Fase 1] Modelar o banco (inicial)", "(Fase 2) Criar telas (MVP)"])).toEqual([]);
  });

  it("aceita JSON e siglas entre colchetes, mas não molde em maiúsculas", async () => {
    const { findJunk } = await import("../src/json.js");
    expect(findJunk(["JSON", "[LGPD]", "[API]"])).toEqual([]);
    expect(findJunk(["[NOME]", "benefício", "<descrição>"])).toHaveLength(3);
  });
});

describe("reparo progressivo e saída estruturada tipada", () => {
  it("refaz só o item ruim e mantém os itens bons (sem refazer o artefato inteiro)", async () => {
    const provider = new MockProvider((call) => {
      if (call.tool!.name === "create_epics") {
        return JSON.stringify({
          epics: [
            { name: "Bom", description: "descrição boa", features: ["f"] },
            { name: "", description: "sem nome", features: ["f"] },
          ],
        });
      }
      if (call.tool!.name === "corrigir_trecho") {
        return JSON.stringify({ value: { name: "Consertado", description: "agora com nome", features: ["f"] } });
      }
      return validFor(call);
    });
    const state = await runPipeline(newState(), fastOpts(provider));
    expect(state.status.epics).toBe("SUCCESS");
    expect(state.epics.map((e) => e.name)).toEqual(["Bom", "Consertado"]);
    expect(names(provider).filter((n) => n === "create_epics")).toHaveLength(1);
    expect(names(provider).filter((n) => n === "corrigir_trecho")).toHaveLength(1);
  });

  it("item que não tem conserto é descartado se a lista tem outros", async () => {
    const provider = new MockProvider((call) => {
      if (call.tool!.name === "create_epics") {
        return JSON.stringify({
          epics: [
            { name: "Bom", description: "ok", features: ["f"] },
            { name: "", description: "ruim", features: ["f"] },
          ],
        });
      }
      return call.tool!.name === "corrigir_trecho" ? '{"value":{}}' : validFor(call);
    });
    const state = await runPipeline(newState(), fastOpts(provider));
    expect(state.status.epics).toBe("SUCCESS");
    expect(state.epics.map((e) => e.name)).toEqual(["Bom"]);
  });

  it("chatWithStructuredOutput devolve o objeto tipado e valida com zod", async () => {
    const { ProjectPlanSchema } = await import("../src/index.js");
    const ok = await new MockProvider().chatWithStructuredOutput(
      [{ role: "user", content: "x" }],
      "m",
      ProjectPlanSchema,
      { name: "plano" },
    );
    expect(ok.tasks.length).toBeGreaterThan(0);
    const bad = new MockProvider(() => '{"section_title":"t"}');
    await expect(
      bad.chatWithStructuredOutput([{ role: "user", content: "x" }], "m", ProjectPlanSchema),
    ).rejects.toMatchObject({ name: "IncompleteResponseError", issues: expect.any(Array) });
  });
});

describe("contexto extra", () => {
  it("entra no fim do contexto de todos os passos, inclusive no refazer, e não vai para o estado", async () => {
    const provider = new MockProvider();
    const extra = "DECISÃO-REGISTRADA: o app é só para iOS";
    const state = await runPipeline(newState(), { ...fastOpts(provider), extraContext: extra });
    expect(provider.calls.length).toBeGreaterThan(5);
    for (const c of provider.calls) expect(system(c)).toContain(extra);
    expect(system(provider.calls[2]!).indexOf("PROMPT-ORIGINAL")).toBeLessThan(
      system(provider.calls[2]!).indexOf(extra),
    );
    expect(JSON.stringify(state)).not.toContain("DECISÃO-REGISTRADA");

    const again = new MockProvider();
    await retryArtifact(state, { ...fastOpts(again), extraContext: "PREMISSA-INVALIDADA" }, "projectPlan");
    expect(again.calls.length).toBeGreaterThan(0);
    for (const c of again.calls) expect(system(c)).toContain("PREMISSA-INVALIDADA");
  });

  it("vazio ou só espaços não muda o prompt", async () => {
    const a = new MockProvider();
    const b = new MockProvider();
    await runPipeline(newState(), { ...fastOpts(a), extraContext: "  " });
    await runPipeline(newState(), fastOpts(b));
    expect(a.calls.map(system)).toEqual(b.calls.map(system));
  });
});
