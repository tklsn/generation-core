import { describe, expect, it } from "vitest";
import {
  InvalidExportError,
  MockProvider,
  UnsupportedSchemaVersionError,
  createState,
  exportProject,
  importProject,
  runPipeline,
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

describe("export v2 (objetos tipados) e import de v1", () => {
  it("exporta documentos e BDD como objetos, schemaVersion 2", async () => {
    const file = exportProject(await fullProject());
    expect(file.schemaVersion).toBe(2);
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
});
