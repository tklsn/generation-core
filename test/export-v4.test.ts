import { describe, expect, it } from "vitest";
import * as z from "zod";
import {
  BddSchema,
  ExpandedPromptSchema,
  InvalidExportError,
  MockProvider,
  createState,
  exportProject,
  importProject,
  runPipeline,
  type ImportOptions,
  type PipelineState,
} from "../src/index.js";
import type { StepDefinition } from "../src/domain/generation/steps.js";
import { epic, epicsReply, fastOpts, validFor } from "./helpers.js";

async function fullProject(): Promise<PipelineState> {
  const provider = new MockProvider((call) =>
    call.tool!.name === "create_epics" ? epicsReply(epic("A"), epic("B")) : validFor(call),
  );
  return runPipeline(createState({ title: "Meu app", prompt: "uma ideia", model: "m" }), fastOpts(provider));
}

async function projectWithExtras(): Promise<PipelineState> {
  const state = await fullProject();
  state.extras = { personas: { status: "SUCCESS", content: { id: "p1", nomes: ["Ana"] } } };
  state.epics[0]!.extras = { metricas: { status: "SUCCESS", content: ["conversão"] } };
  state.epics[1]!.extras = { metricas: { status: "FAILURE" } };
  return state;
}

/** Acrescenta campos do app no topo e no meio de um documento e do BDD. */
async function projectWithMoreFields(): Promise<PipelineState> {
  const state = await fullProject();
  const prompt = state.documents.expandedPrompt!;
  Object.assign(prompt, { publico: "lojistas" });
  Object.assign(prompt.features[0]!, { esforco: 3 });
  Object.assign(state.epics[0]!.bdd!.features[0]!.scenarios[0]!, { tags: ["fumaça"] });
  return state;
}

const fileOf = (state: PipelineState) => JSON.parse(JSON.stringify(exportProject(state)));
const viaFile = (state: PipelineState, opts?: ImportOptions) => importProject(fileOf(state), opts);

describe("quando sai v3 e quando sai v4", () => {
  it("sem nada do app, sai o v3 de sempre, mesmo com extras vazios", async () => {
    const state = await fullProject();
    const plain = fileOf(state);
    state.extras = {};
    state.epics[0]!.extras = {};

    const file = fileOf(state);
    expect(file.schemaVersion).toBe(3);
    expect({ ...file, exportedAt: plain.exportedAt }).toEqual(plain);
    expect(JSON.stringify(file)).not.toContain("extras");
  });

  it("ordem diferente das chaves de um documento não é campo a mais", async () => {
    const state = await fullProject();
    const { overview, ...rest } = state.documents.expandedPrompt!;
    state.documents.expandedPrompt = { ...rest, overview };
    expect(exportProject(state).schemaVersion).toBe(3);
  });

  it("documento fora do formato continua saindo em v3", async () => {
    const state = await fullProject();
    state.documents.expandedPrompt = { x: 1 } as never;
    expect(exportProject(state).schemaVersion).toBe(3);
  });

  it.each(["do projeto", "de um épico"])("extra %s sai v4", async (where) => {
    const state = await fullProject();
    const owner = where === "do projeto" ? state : state.epics[1]!;
    owner.extras = { personas: { status: "PENDING" } };
    expect(exportProject(state).schemaVersion).toBe(4);
  });

  it.each([
    ["no topo de um documento", (s: PipelineState) => s.documents.projectPlan!],
    ["dentro de um documento", (s: PipelineState) => s.documents.expandedPrompt!.features[0]!],
    ["dentro do BDD", (s: PipelineState) => s.epics[0]!.bdd!.features[0]!.scenarios[0]!],
  ])("campo a mais %s sai v4", async (_, target) => {
    const state = await fullProject();
    Object.assign(target(state), { extra: true });
    expect(exportProject(state).schemaVersion).toBe(4);
  });
});

describe("ida e volta no v4", () => {
  it.each([
    ["extras", projectWithExtras],
    ["campos a mais", projectWithMoreFields],
  ])("com preserveIds, %s voltam sem perda", async (_, build) => {
    const state = await build();
    expect(viaFile(state, { preserveIds: true })).toEqual(state);
  });

  it("sem preserveIds, troca os ids do projeto, mas não mexe no conteúdo", async () => {
    const state = await projectWithExtras();
    Object.assign(state.documents.expandedPrompt!, { id: "do-app" });
    const back = viaFile(state);

    expect(back.id).not.toBe(state.id);
    expect(back.epics[0]!.id).not.toBe(state.epics[0]!.id);
    expect(back.extras).toEqual(state.extras);
    expect(back.epics.map((e) => e.extras)).toEqual(state.epics.map((e) => e.extras));
    expect(back.documents).toEqual(state.documents);
  });

  it("chave de API no estado não vai para o arquivo", async () => {
    const state = await projectWithExtras();
    const secret = { apiKey: "sk-SEGREDO" };
    Object.assign(state, secret);
    Object.assign(state.epics[0]!, secret);
    Object.assign(state.extras!.personas!, secret);
    Object.assign(state.epics[0]!.extras!.metricas!, secret);
    expect(JSON.stringify(exportProject(state))).not.toContain("SEGREDO");
  });

  it.each([
    ["na raiz", (file: any) => file],
    ["no projeto", (file: any) => file.project],
    ["no épico", (file: any) => file.epics[0]],
    ["no artefato", (file: any) => file.artifacts[0]],
    ["no extra", (file: any) => file.project.extras.personas],
  ])("campo desconhecido %s é recusado", async (_, target) => {
    const file = fileOf(await projectWithExtras());
    target(file).apiKey = "x";
    expect(() => importProject(file)).toThrow(InvalidExportError);
  });

  it("documento e BDD fora do formato são recusados, apontando o campo", async () => {
    const file = fileOf(await projectWithExtras());
    delete file.artifacts[0].content.overview;
    expect(() => importProject(file)).toThrow(/artifacts\[0\]\.content\.overview/);

    const bdd = fileOf(await projectWithExtras());
    bdd.epics[0].bdd.features = [];
    expect(() => importProject(bdd)).toThrow(/epics\[0\]\.bdd\.features/);
  });
});

describe("importar com o workflow do app", () => {
  const step = (kind: string, scope: StepDefinition["scope"], schema: z.ZodType): StepDefinition => ({
    kind,
    scope,
    schema,
    name: kind,
    description: kind,
    promptRef: kind,
    uses: ["prompt"],
  });
  const workflow = {
    steps: [
      step("expandedPrompt", "project", ExpandedPromptSchema.extend({ publico: z.string() })),
      step("bdd", "epic", BddSchema),
      step("personas", "project", z.object({ nomes: z.array(z.string()) })),
      step("metricas", "epic", z.array(z.string())),
    ],
  };

  it("aceita o que bate com os schemas e devolve o conteúdo inteiro", async () => {
    const state = await projectWithExtras();
    Object.assign(state.documents.expandedPrompt!, { publico: "lojistas" });
    expect(viaFile(state, { preserveIds: true, workflow })).toEqual(state);
  });

  it.each([
    ["extra do projeto", (file: any) => (file.project.extras.personas.content.nomes = [1]), /"personas".*\n.*nomes/s],
    ["extra de épico", (file: any) => (file.epics[0].extras.metricas.content = [2]), /"metricas" no épico "A".*\[0\]/s],
    ["documento", (file: any) => delete file.artifacts[0].content.publico, /"expandedPrompt".*publico/s],
  ])("recusa %s fora do formato, citando o passo e o campo", async (_, spoil, message) => {
    const state = await projectWithExtras();
    Object.assign(state.documents.expandedPrompt!, { publico: "lojistas" });
    const file = fileOf(state);
    spoil(file);
    expect(() => importProject(file, { workflow })).toThrow(InvalidExportError);
    expect(() => importProject(file, { workflow })).toThrow(message);
  });

  it("não confere extra que o workflow não conhece", async () => {
    const state = await fullProject();
    Object.assign(state.documents.expandedPrompt!, { publico: "lojistas" });
    state.extras = { roadmap: { status: "SUCCESS", content: 42 } };
    expect(viaFile(state, { workflow }).extras).toEqual(state.extras);
  });
});

describe("versões anteriores", () => {
  it.each([1, 2, 3])("v%i continua sendo lido", async (version) => {
    const state = await fullProject();
    const file = fileOf(state);
    file.schemaVersion = version;
    if (version === 1) {
      for (const a of file.artifacts) a.content = JSON.stringify(a.content);
      for (const e of file.epics) e.bdd = JSON.stringify(e.bdd);
    }
    expect(importProject(file, { preserveIds: true })).toEqual(state);
  });

  it("v3 não aceita extras", async () => {
    const file = { ...fileOf(await projectWithExtras()), schemaVersion: 3 };
    expect(() => importProject(file)).toThrow(InvalidExportError);
  });
});
