import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createState,
  defaultWorkflow,
  DOCUMENT_KINDS,
  ExpandedPromptSchema,
  exportProject,
  generateFrom,
  importProject,
  MissingModelError,
  type MockCall,
  MockProvider,
  type NewStep,
  type PipelineOptions,
  PromptLocaleNotAvailableError,
  retryArtifact,
  runPipeline,
  type Texts,
  WorkflowError,
} from "../src/index.js";
import { fastOpts, httpError, systemOf, toolName, validFor } from "./helpers.js";

const Note = z.object({ text: z.string().min(1) });

const step = (kind: string, uses: string[], extra: Partial<NewStep> = {}): NewStep => ({
  kind,
  scope: "project",
  schema: Note,
  prompt: { header: `[${kind}] %{context}%` },
  uses,
  ...extra,
});

const newState = () => createState({ title: "T", prompt: "P", model: "m" });

const run = async (options: Partial<PipelineOptions> = {}, mock = new MockProvider((call) => validFor(call))) => ({
  state: await runPipeline(newState(), { ...fastOpts(mock), maxRetries: 1, ...options }),
  mock,
});

describe("onChange que troca partes do estado por cópias", () => {
  it("não perde documentos, status, histórias nem extras", async () => {
    const workflow = defaultWorkflow
      .add(step("riscos", ["prompt"]))
      .add(step("estimativa", ["description"], { scope: "epic" }));
    const { state } = await run({
      workflow,
      concurrency: 3,
      onChange: (s) => {
        s.documents = { ...s.documents };
        s.status = { ...s.status };
        s.epics = s.epics.map((epic) => ({ ...epic, status: { ...epic.status } }));
      },
    });

    expect(Object.keys(state.documents)).toEqual(DOCUMENT_KINDS);
    expect(Object.values(state.status).every((status) => status === "SUCCESS")).toBe(true);
    expect(state.extras?.riscos).toMatchObject({ status: "SUCCESS", content: { text: expect.any(String) } });
    for (const epic of state.epics) {
      expect(epic.status).toEqual({ bdd: "SUCCESS", userStories: "SUCCESS" });
      expect(epic.bdd).toBeDefined();
      expect(epic.userStories.length).toBeGreaterThan(0);
      expect(epic.extras?.estimativa?.status).toBe("SUCCESS");
    }
  });
});

describe("schema trocado em um passo do pacote", () => {
  it("falha no próprio passo quando o resultado não serve para quem lê o formato original", async () => {
    const workflow = defaultWorkflow.change("expandedPrompt", {
      schema: ExpandedPromptSchema.extend({ overview: z.array(z.string()) }),
    });
    const { state } = await run({ workflow });

    expect(state.status.expandedPrompt).toBe("FAILURE");
    expect(state.errors.expandedPrompt).toContain("overview");
  });

  it("com campos a mais, exporta e importa de volta", async () => {
    const workflow = defaultWorkflow.change("expandedPrompt", {
      schema: ExpandedPromptSchema.extend({ publico: z.string() }),
    });
    const { state } = await run({ workflow });

    const imported = importProject(JSON.stringify(exportProject(state)), { workflow });
    expect(imported.documents.expandedPrompt).toHaveProperty("publico");
  });
});

describe("montagem", () => {
  it("passo que depende de um passo do fim também vai para o fim", () => {
    const workflow = defaultWorkflow
      .add(step("roadmap", ["epics"]))
      .add(step("resumo", ["roadmap"]))
      .add(step("nota", ["prompt"], { usesPrevious: ["epics"] }));

    expect(workflow.steps.slice(-3).map(({ kind }) => kind)).toEqual(["roadmap", "resumo", "nota"]);
  });

  it("quem recebe um passo não consegue mudar o workflow de onde ele veio", () => {
    const uses = ["prompt"];
    const workflow = defaultWorkflow.add(step("riscos", uses));
    uses.push("epics");

    expect(workflow.steps.find(({ kind }) => kind === "riscos")!.uses).toEqual(["prompt"]);
    expect(() => defaultWorkflow.change("epics", (s) => ({ uses: (s.uses as string[]).splice(0) }))).toThrow(TypeError);
  });

  it.each([{ uses: undefined }, { schema: undefined }, { name: undefined }])("recusa %o com erro claro", (patch) => {
    expect(() => defaultWorkflow.change("epics", patch)).toThrow(WorkflowError);
  });

  it("recusa schema que não é objeto", () => {
    expect(() => defaultWorkflow.add(step("lista", ["prompt"], { schema: z.array(z.string()) }))).toThrow(/z\.object/);
  });
});

describe("erro de uso em retryArtifact aparece antes de apagar", () => {
  it.each<[string, Partial<PipelineOptions>, new (...args: any[]) => Error]>([
    ["concurrency inválida", { concurrency: 0 }, RangeError],
    ["sem modelo", { model: undefined }, MissingModelError],
    [
      "gerador próprio sem prompt no idioma",
      { locale: "en-US", profile: generateFrom(async () => ({})) },
      PromptLocaleNotAvailableError,
    ],
  ])("%s", async (_, options, error) => {
    const { state, mock } = await run();
    state.model = undefined;
    const before = structuredClone(state);

    await expect(retryArtifact(state, { ...fastOpts(mock), ...options }, "expandedPrompt")).rejects.toThrow(error);
    expect(state).toEqual(before);
  });
});

it("erro de um passo que saiu do workflow não fica no estado", async () => {
  const failing = new MockProvider((call: MockCall) => {
    if (toolName(call) === "riscos") throw httpError(400);
    return validFor(call);
  });
  const { state } = await run({ workflow: defaultWorkflow.add(step("riscos", ["prompt"])) }, failing);
  expect(state.errors).toHaveProperty("riscos");

  await runPipeline(state, fastOpts(failing));
  expect(state.errors).toEqual({});
});

it("texto indefinido em `texts` mantém o padrão", async () => {
  const texts: Partial<Texts> = { start: undefined, language: undefined };
  const { state, mock } = await run({ texts });

  expect(state.errors).toEqual({});
  expect(mock.calls[0]!.messages[1]!.content).toBe("Execute a tarefa descrita acima.");
});

it("reparo entra em campo com valor padrão", async () => {
  const schema = z.object({ itens: z.array(z.string().min(3)).default([]) });
  const mock = new MockProvider((call) => {
    if (toolName(call) === "corrigir_trecho") return JSON.stringify({ value: "corrigido" });
    return toolName(call) === "lista" ? JSON.stringify({ itens: ["válido", "x"] }) : validFor(call);
  });
  const { state } = await run({ workflow: defaultWorkflow.add(step("lista", ["prompt"], { schema })) }, mock);

  expect(state.extras?.lista?.content).toEqual({ itens: ["válido", "corrigido"] });
});

it("passo do fim recebe os resultados extras de cada épico", async () => {
  const workflow = defaultWorkflow
    .add(step("estimativa", ["description"], { scope: "epic" }))
    .add(step("roadmap", ["epics"]));
  const { state, mock } = await run({ workflow });

  const context = systemOf(mock.calls.find((call) => toolName(call) === "roadmap")!);
  expect(context).toContain(`"estimativa":${JSON.stringify(state.epics[0]!.extras!.estimativa!.content)}`);
});
