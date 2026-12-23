import { describe, expect, it } from "vitest";
import {
  InvalidExportError,
  MockProvider,
  UnsupportedSchemaVersionError,
  createState,
  exportProject,
  importProject,
  runPipeline,
  type DecisionSupport,
  type PipelineState,
} from "../src/index.js";
import { fastOpts, validFor } from "./helpers.js";

/** Projeto completo, com 2 épicos (cada um com histórias e BDD). */
async function fullProject(): Promise<PipelineState> {
  const provider = new MockProvider((call) =>
    call.tool!.name === "create_epics"
      ? JSON.stringify({
          epics: [
            { name: "A", description: "épico A", features: ["f1", "f2"] },
            { name: "B", description: "épico B", features: ["f3"] },
          ],
        })
      : validFor(call),
  );
  const state = createState({
    title: "Meu app",
    prompt: "uma ideia",
    language: "en",
    provider: "openai",
    model: "gpt-x",
  });
  return runPipeline(state, fastOpts(provider));
}

/** Passa pelo texto, como o arquivo `.json` de verdade. */
const viaFile = (state: PipelineState, opts?: Parameters<typeof importProject>[1]) =>
  importProject(JSON.parse(JSON.stringify(exportProject(state))), opts);

describe("exportar e reimportar", () => {
  it("com preserveIds, devolve o mesmo projeto", async () => {
    const state = await fullProject();
    expect(state.epics).toHaveLength(2);
    expect(viaFile(state, { preserveIds: true })).toEqual(state);
  });

  it("projeto incompleto (falha no meio) também volta igual, menos o texto dos erros", async () => {
    const provider = new MockProvider((call) => {
      if (call.tool!.name.includes("plan") || call.tool!.name === "generate_project_plan") throw new Error("x");
      return validFor(call);
    });
    const state = await runPipeline(createState({ title: "T", prompt: "p", model: "m" }), fastOpts(provider));
    const failed = Object.entries(state.status).filter(([, v]) => v === "FAILURE");
    // garante que o cenário de fato tem uma falha (senão o teste não prova nada)
    expect(failed.length + Object.keys(state.errors).length).toBeGreaterThan(0);

    const back = viaFile(state, { preserveIds: true });
    expect(back).toEqual({ ...state, errors: {} });
  });

  it("sem preserveIds (padrão): ids novos, originalId guardado, conteúdo igual", async () => {
    const state = await fullProject();
    const back = viaFile(state);

    expect(back.id).not.toBe(state.id);
    expect(back.originalId).toBe(state.id);
    expect(back.epics.map((e) => e.originalId)).toEqual(state.epics.map((e) => e.id));
    expect(back.epics.map((e) => e.id)).not.toContain(state.epics[0]!.id);
    const allIds = [back.id, ...back.epics.flatMap((e) => [e.id, ...e.userStories.map((s) => s.id)])];
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(back.epics[0]!.userStories[0]!.originalId).toBe(state.epics[0]!.userStories[0]!.id);

    // fora os ids, é o mesmo projeto
    const strip = (s: PipelineState) =>
      JSON.parse(JSON.stringify(s, (k, v) => (k === "id" || k === "originalId" ? undefined : v)));
    expect(strip(back)).toEqual(strip(state));
  });

  it("aceita o JSON como texto", async () => {
    const state = await fullProject();
    const text = JSON.stringify(exportProject(state));
    expect(importProject(text, { preserveIds: true })).toEqual(state);
  });

  it("o export não tem segredos, mesmo que o estado carregue um campo extra", async () => {
    const state = (await fullProject()) as PipelineState & { apiKey?: string };
    state.apiKey = "sk-SEGREDO-123456789012345678901234";
    const text = JSON.stringify(exportProject(state));
    expect(text).not.toContain("SEGREDO");
    expect(text).not.toMatch(/api.?key/i);
  });
});

describe("importação rejeita arquivos ruins, com erro claro", () => {
  it("versão desconhecida", async () => {
    const file = { ...exportProject(await fullProject()), schemaVersion: 999 };
    const error = (() => {
      try {
        importProject(file);
      } catch (e) {
        return e as Error;
      }
    })();
    expect(error).toBeInstanceOf(UnsupportedSchemaVersionError);
    expect(error!.message).toContain("999");
    expect(error!.message).toContain("suportadas: 1");
  });

  it("sem schemaVersion", () => {
    expect(() => importProject({ project: {} })).toThrow(InvalidExportError);
    expect(() => importProject({})).toThrow(/schemaVersion/);
  });

  it("não é JSON, ou nem é objeto", () => {
    expect(() => importProject("isto não é json")).toThrow(/JSON válido/);
    expect(() => importProject(42)).toThrow(InvalidExportError);
    expect(() => importProject(null)).toThrow(InvalidExportError);
  });

  it("campo obrigatório faltando: o erro aponta o caminho", async () => {
    const file = JSON.parse(JSON.stringify(exportProject(await fullProject())));
    delete file.project.title;
    expect(() => importProject(file)).toThrow(/title/);
  });

  it("campo desconhecido (ex.: apiKey) é rejeitado, não ignorado", async () => {
    const file = JSON.parse(JSON.stringify(exportProject(await fullProject())));
    file.generation.apiKey = "sk-x";
    expect(() => importProject(file)).toThrow(InvalidExportError);
  });

  it("status inválido num épico", async () => {
    const file = JSON.parse(JSON.stringify(exportProject(await fullProject())));
    file.epics[0].status.bdd = "TALVEZ";
    expect(() => importProject(file)).toThrow(InvalidExportError);
  });
});

describe("formatos anteriores", () => {
  it("exporta documentos e BDD como objetos, schemaVersion 3", async () => {
    const file = exportProject(await fullProject());
    expect(file.schemaVersion).toBe(3);
    expect(typeof file.artifacts[0]!.content).toBe("object");
    expect(typeof file.epics[0]!.bdd).toBe("object");
  });

  it("importa um arquivo v1 (conteúdo em string JSON) e devolve objetos tipados", async () => {
    const v2 = JSON.parse(JSON.stringify(exportProject(await fullProject())));
    const v1 = {
      ...v2,
      schemaVersion: 1,
      artifacts: v2.artifacts.map((a: { content: unknown }) => ({ ...a, content: JSON.stringify(a.content) })),
      epics: v2.epics.map((e: { bdd: unknown }) => ({ ...e, bdd: JSON.stringify(e.bdd) })),
    };
    const state = importProject(v1);
    expect(state.documents.expandedPrompt).toEqual(v2.artifacts[0].content);
    expect(state.epics[0]!.bdd).toEqual(v2.epics[0].bdd);
  });

  it("v1 com documento fora do formato dá erro claro", async () => {
    const v2 = JSON.parse(JSON.stringify(exportProject(await fullProject())));
    const v1 = {
      ...v2,
      schemaVersion: 1,
      artifacts: [{ ...v2.artifacts[0], content: '{"x":1}' }],
      epics: [],
    };
    expect(() => importProject(v1)).toThrow(InvalidExportError);
  });

  it("importa um arquivo v2", async () => {
    const state = await fullProject();
    const v2 = { ...JSON.parse(JSON.stringify(exportProject(state))), schemaVersion: 2 };
    expect(importProject(v2, { preserveIds: true })).toEqual(state);
  });
});

describe("v3: apoio à decisão, prioridades, andamento e origem", () => {
  const support: DecisionSupport = {
    decisions: [
      {
        id: "d1",
        question: "Qual banco?",
        state: "DECIDED",
        chosenOptionId: "o1",
        justification: "a equipe conhece",
        decidedAt: "2026-12-23T10:00:00.000Z",
        options: [
          { id: "o1", label: "Postgres", origin: "USER", inMatrix: true },
          {
            id: "o2",
            label: "SQLite",
            origin: "AI",
            inMatrix: true,
            details: { pros: ["simples"], cons: [], assumptions: [] },
          },
        ],
        criteria: [{ id: "c1", label: "Custo", weight: 50 }],
        scores: [{ optionId: "o1", criterionId: "c1", value: 8, confirmed: true }],
        rankingSnapshot: {
          at: "2026-12-23T10:00:00.000Z",
          criteria: [{ id: "c1", label: "Custo", weight: 50 }],
          options: [{ id: "o1", label: "Postgres" }],
          scores: [{ optionId: "o1", criterionId: "c1", value: 8, confirmed: true }],
          ranking: [{ optionId: "o1", total: 8, position: 1 }],
        },
      },
    ],
    assumptions: [
      {
        id: "a1",
        text: "até mil usuários",
        state: "INVALIDATED",
        reason: "o cliente disse dez mil",
        origin: "AI",
        artifact: "projectScope",
        links: [{ decisionId: "d1" }, { artifact: "projectScope", quote: "mil", stale: true }],
      },
    ],
    risks: [
      { id: "r1", text: "atraso", probability: 2, impact: 3, state: "CONFIRMED", origin: "USER", response: "mitigate" },
    ],
  };
  const withSupport = async () => {
    const state = await fullProject();
    state.support = structuredClone(support);
    state.epics[0]!.priorities = [{ method: "RICE", fields: { reach: 10 } }];
    Object.assign(state.epics[0]!.userStories[0]!, { priority: "must", progress: "DONE" });
    return state;
  };

  it("volta tudo igual, com a origem", async () => {
    const state = await withSupport();
    const back = importProject(JSON.stringify(exportProject(state, "sofia")), { preserveIds: true });
    expect(back).toEqual({ ...state, source: { app: "sofia", projectId: state.id } });
  });

  it("ids novos mantêm as ligações", async () => {
    const { support: s } = viaFile(await withSupport());
    const d = s!.decisions[0]!;
    expect(d.id).not.toBe("d1");
    expect(d.chosenOptionId).toBe(d.options[0]!.id);
    expect(d.scores[0]).toMatchObject({ optionId: d.options[0]!.id, criterionId: d.criteria[0]!.id });
    expect(d.rankingSnapshot!.ranking[0]!.optionId).toBe(d.options[0]!.id);
    expect(s!.assumptions[0]!.links[0]!.decisionId).toBe(d.id);
    expect(JSON.stringify(s)).not.toMatch(/"(d1|o1|o2|c1|a1|r1)"/);
  });

  it("rejeita ligação quebrada e campo desconhecido", async () => {
    const file = () => withSupport().then((s) => JSON.parse(JSON.stringify(exportProject(s))));
    const broken = await file();
    broken.support.assumptions[0].links[0].decisionId = "outra";
    expect(() => importProject(broken)).toThrow(/decisão que não existe/);
    const choice = await file();
    choice.support.decisions[0].chosenOptionId = "outra";
    expect(() => importProject(choice)).toThrow(/não está entre as opções/);
    const extra = await file();
    extra.support.risks[0].apiKey = "x";
    expect(() => importProject(extra)).toThrow(InvalidExportError);
  });
});
