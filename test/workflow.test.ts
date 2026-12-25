import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BddSchema,
  defaultWorkflow,
  DOCUMENT_KINDS,
  EpicListSchema,
  EpicNotFoundError,
  ExpandedPromptSchema,
  exportProject,
  generateFrom,
  importProject,
  listPromptKeys,
  MissingModelError,
  type MockCall,
  MockProvider,
  type NewStep,
  type PipelineOptions,
  ProjectPlanSchema,
  type PromptCatalog,
  PromptLocaleNotAvailableError,
  PromptNotFoundError,
  retryArtifact,
  runPipeline,
  UnknownStepError,
  type Workflow,
  WorkflowError,
} from "../src/index.js";
import {
  BDD,
  callsOf,
  contextOf,
  DOC_TOOLS as DOCS,
  epic,
  epicsReply,
  failWhen,
  fastOpts,
  mockEpics,
  newState as baseState,
  STORIES,
  systemOf,
  toolName,
  toolNames,
  validFor,
} from "./helpers.js";

const Note = z.object({ text: z.string().min(1) });

/** Prompts dos passos do app; os do pacote continuam valendo para os passos do pacote. */
const prompts: PromptCatalog = {
  version: "app",
  get: (key) => (listPromptKeys().includes(key) ? undefined : { header: `[${key}]\n%{context}%` }),
};

const step = (kind: string, uses: string[], extra: Partial<NewStep> = {}): NewStep => ({
  kind,
  scope: "project",
  schema: Note,
  uses,
  ...extra,
});
const epicStep = (kind: string, uses: string[], extra: Partial<NewStep> = {}) =>
  step(kind, uses, { scope: "epic", ...extra });

const newState = () => baseState({ prompt: "PROMPT-ORIGINAL" });

/** Cada resposta leva o nome da tool, para achar o resultado de um passo no contexto de outro. */
const mark = (call: MockCall) => validFor(call, { marca: `<${toolName(call)}>` });

const provider = (respond = mark, ...epics: string[]) =>
  epics.length > 0 ? mockEpics(epics, respond) : new MockProvider(respond);

const run = async (workflow: Workflow, mock = provider(), options: Partial<PipelineOptions> = {}) => {
  const state = await runPipeline(newState(), { ...fastOpts(mock), prompts, workflow, ...options });
  return { state, mock, names: toolNames(mock), contextOf: (name: string) => contextOf(mock, name) };
};

/** Falha enquanto `failing.on` for true. */
function flaky(failOn: (call: MockCall) => boolean, ...epics: string[]) {
  const failing = { on: true };
  const mock = provider(
    failWhen((call) => failing.on && failOn(call), undefined, mark),
    ...epics,
  );
  return { mock, failing };
}

const named = (name: string) => (call: MockCall) => toolName(call) === name;

describe("adicionar passos", () => {
  it("no início", async () => {
    const workflow = defaultWorkflow
      .add(step("intro", ["prompt"]), { before: "expandedPrompt" })
      .change("expandedPrompt", { uses: ["prompt", "intro"] });
    const { state, names, contextOf } = await run(workflow);

    expect(names.slice(0, 2)).toEqual(["intro", DOCS[0]]);
    expect(contextOf(DOCS[0]!)).toContain("<intro>");
    expect(state.extras!.intro).toEqual({ status: "SUCCESS", content: { text: "<intro> text" } });
    expect(state.status).not.toHaveProperty("intro");
  });

  it("no meio: sem posição, o passo de projeto entra antes dos épicos", async () => {
    const workflow = defaultWorkflow
      .add(step("personas", ["expandedPrompt"]))
      .add(step("tom-de-voz", ["prompt"]), { after: "expandedPrompt" })
      .change("epics", (current) => ({ uses: [...current.uses, "personas"] }));
    const { names, contextOf } = await run(workflow);

    expect(names.slice(0, 8)).toEqual([DOCS[0], "tom_de_voz", ...DOCS.slice(1), "personas", "create_epics"]);
    expect(contextOf("create_epics")).toContain("<personas>");
  });

  it("por épico: roda uma vez em cada um, depois dos outros por épico", async () => {
    const workflow = defaultWorkflow.add(epicStep("riscos", ["name", "userStories"]));
    const { state, names, contextOf } = await run(workflow, provider(mark, "A", "B"));

    expect(names.slice(6)).toEqual([BDD, BDD, STORIES, STORIES, "riscos", "riscos"]);
    expect(contextOf("riscos")).toContain(`<${STORIES}>`);
    expect(state.epics.map((e) => e.extras!.riscos!.status)).toEqual(["SUCCESS", "SUCCESS"]);
    expect(state.extras).toBeUndefined();
  });

  it("no fim: quem usa os épicos recebe cada um com as histórias", async () => {
    const workflow = defaultWorkflow.add(step("roadmap", ["epics"]));
    const { names, contextOf } = await run(workflow, provider(mark, "A", "B"), { concurrency: 4 });

    expect(names.at(-1)).toBe("roadmap");
    const parts = contextOf("roadmap")
      .split("\n")
      .filter((line) => line.startsWith('{"name"'));
    expect(parts.map((part) => JSON.parse(part))).toEqual(
      ["A", "B"].map((name) => ({
        ...epic(name),
        userStories: [{ title: expect.any(String), description: expect.any(String) }],
      })),
    );
  });

  it("o passo do fim só roda com todos os passos por épico prontos", async () => {
    const workflow = defaultWorkflow.add(step("roadmap", ["epics"]));
    const { mock, failing } = flaky(
      (call) => toolName(call) === STORIES && systemOf(call).includes("épico B"),
      "A",
      "B",
    );
    const { state, names } = await run(workflow, mock);

    expect(names).not.toContain("roadmap");
    expect(state.extras).toBeUndefined();

    failing.on = false;
    await runPipeline(state, { ...fastOpts(mock), prompts, workflow });
    expect(state.extras!.roadmap!.status).toBe("SUCCESS");
  });

  it("passo que depende de um passo do fim também vai para o fim", () => {
    const workflow = defaultWorkflow
      .add(step("roadmap", ["epics"]))
      .add(step("resumo", ["roadmap"]))
      .add(step("nota", ["prompt"], { usesPrevious: ["epics"] }));

    expect(workflow.steps.slice(-3).map(({ kind }) => kind)).toEqual(["roadmap", "resumo", "nota"]);
  });

  it("passo do fim recebe os resultados extras de cada épico", async () => {
    const workflow = defaultWorkflow.add(epicStep("estimativa", ["description"])).add(step("roadmap", ["epics"]));
    const { state, contextOf } = await run(workflow);

    const extra = state.epics[0]!.extras!.estimativa!.content;
    expect(contextOf("roadmap")).toContain(`"estimativa":${JSON.stringify(extra)}`);
  });

  it("quem recebe um passo não consegue mudar o workflow de onde ele veio", () => {
    const uses = ["prompt"];
    const workflow = defaultWorkflow.add(step("riscos", uses));
    uses.push("epics");

    expect(workflow.steps.find(({ kind }) => kind === "riscos")!.uses).toEqual(["prompt"]);
    expect(() => defaultWorkflow.change("epics", (s) => ({ uses: (s.uses as string[]).splice(0) }))).toThrow(TypeError);
  });

  it("check é tipado pelo schema e o passo o leva", () => {
    const workflow = defaultWorkflow.add({
      kind: "personas",
      scope: "project",
      schema: Note,
      uses: ["prompt"],
      check: (value) => (value.text.length > 0 ? [] : [{ path: ["text"], message: "vazio" }]),
    });
    const added = workflow.steps.find((s) => s.kind === "personas")!;
    expect(added).toMatchObject({ promptRef: "personas", name: "personas", description: "" });
    expect(added.check!({ text: "" })).toHaveLength(1);
  });
});

describe("trocar e remover", () => {
  it("devolve outro workflow, sem mudar o original", () => {
    const changed = defaultWorkflow.change("epics", { model: "maior" }).remove("projectPlan");
    expect(changed.steps).toHaveLength(defaultWorkflow.steps.length - 1);
    expect(defaultWorkflow.steps.find((s) => s.kind === "epics")!.model).toBeUndefined();
    expect(defaultWorkflow.steps).toHaveLength(8);
  });

  it("aceita um schema com campos a mais nos documentos e no BDD", async () => {
    const workflow = defaultWorkflow
      .change("projectPlan", { schema: ProjectPlanSchema.extend({ budget: z.string() }) })
      .change("bdd", { schema: BddSchema.extend({ notes: z.string() }) });
    const { state } = await run(workflow);
    expect(state.documents.projectPlan).toHaveProperty("budget");
    expect(state.epics[0]!.bdd).toHaveProperty("notes");
  });

  it("remover tira o passo também do contexto dos outros", async () => {
    const workflow = defaultWorkflow.remove("projectPlan").remove("expandedPrompt").remove("bdd");
    const { state, names } = await run(workflow);

    expect(names).toEqual([DOCS[1], DOCS[3], DOCS[4], "create_epics", STORIES]);
    expect(state.errors).toEqual({});
    const epics = workflow.steps.find((s) => s.kind === "epics")!;
    expect(epics.uses).toEqual(["prompt", "requirementDocument", "projectScope", "projectArchitecture"]);
    expect(epics).not.toHaveProperty("usesPrevious");
  });
});

describe("schema trocado em um passo do pacote", () => {
  it("falha no próprio passo quando o resultado não serve para quem lê o formato original", async () => {
    const workflow = defaultWorkflow.change("expandedPrompt", {
      schema: ExpandedPromptSchema.extend({ overview: z.array(z.string()) }),
    });
    const { state } = await run(workflow);

    expect(state.status.expandedPrompt).toBe("FAILURE");
    expect(state.errors.expandedPrompt).toContain("overview");
  });

  it("com campos a mais, exporta e importa de volta", async () => {
    const workflow = defaultWorkflow.change("expandedPrompt", {
      schema: ExpandedPromptSchema.extend({ publico: z.string() }),
    });
    const { state } = await run(workflow);

    const imported = importProject(JSON.stringify(exportProject(state)), { workflow });
    expect(imported.documents.expandedPrompt).toHaveProperty("publico");
  });
});

describe("contexto", () => {
  const workflow = defaultWorkflow
    .add(step("personas", ["prompt"]))
    .add(epicStep("riscos", ["name", "features"]))
    .add(epicStep("testes", ["description", "bdd", "personas", "riscos"]));

  it("accumulated: o épico primeiro, depois os resultados dele e os do projeto", async () => {
    const { contextOf } = await run(workflow, provider(mark, "A"));
    const context = contextOf("testes");
    const positions = ["épico A", `<${BDD}>`, "<personas>", "<riscos>"].map((part) => context.indexOf(part));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("previous: só o último de uses", async () => {
    const { contextOf } = await run(workflow, provider(mark, "A"), { contextMode: "previous" });
    const context = contextOf("testes");
    expect(context).toContain("<riscos>");
    expect(context).not.toContain("<personas>");
    expect(context).not.toContain("épico A");
  });
});

describe("passo extra: falha, retomada, refação e cancelamento", () => {
  const workflow = defaultWorkflow.add(step("personas", ["expandedPrompt"]), { after: "expandedPrompt" });

  it("falha do passo de projeto para o pipeline; rodar de novo continua dele", async () => {
    const { mock, failing } = flaky(named("personas"));
    const { state, names } = await run(workflow, mock);
    expect(state.extras!.personas).toEqual({ status: "FAILURE" });
    expect(state.errors).toEqual({ personas: "ruim" });
    expect(names).toEqual([DOCS[0], "personas"]);

    failing.on = false;
    await runPipeline(state, { ...fastOpts(mock), prompts, workflow });
    expect(mock.calls.slice(2).map(toolName)[0]).toBe("personas");
    expect(state.extras!.personas!.status).toBe("SUCCESS");
    expect(state.errors).toEqual({});
  });

  it("refazer apaga o passo e os de projeto seguintes, com os épicos", async () => {
    const full = workflow.add(step("roadmap", ["epics"]));
    const { state } = await run(full);
    const redo = provider();
    await retryArtifact(state, { ...fastOpts(redo), prompts, workflow: full }, "personas");
    expect(toolNames(redo)).toEqual(["personas", ...DOCS.slice(1), "create_epics", BDD, STORIES, "roadmap"]);
  });

  it("refazer um passo por épico mexe só nele, no épico pedido ou em todos", async () => {
    const full = defaultWorkflow.add(epicStep("riscos", ["name"]));
    const { state } = await run(full, provider(mark, "A", "B"));
    const redo = provider();
    const options = { ...fastOpts(redo), prompts, workflow: full };

    await retryArtifact(state, options, "riscos", state.epics[1]!.id);
    expect(redo.calls).toHaveLength(1);
    await retryArtifact(state, options, "riscos");
    expect(toolNames(redo)).toEqual(["riscos", "riscos", "riscos"]);
  });

  it("kind fora do workflow ou épico inexistente não mexem no estado", async () => {
    const { state } = await run(defaultWorkflow);
    const before = structuredClone(state);
    const options = { ...fastOpts(provider()), prompts };
    await expect(retryArtifact(state, options, "personas")).rejects.toThrow(UnknownStepError);
    await expect(
      retryArtifact(state, { ...options, workflow: defaultWorkflow.add(epicStep("riscos", ["name"])) }, "riscos", "x"),
    ).rejects.toThrow(EpicNotFoundError);
    await expect(retryArtifact(state, options, "userStories", "outro")).rejects.toThrow(EpicNotFoundError);
    expect(state).toEqual(before);
  });

  it("cancelado no passo extra, ele fica PENDING e é retomado", async () => {
    const controller = new AbortController();
    const mock = provider((call) => {
      if (toolName(call) !== "personas") return mark(call);
      controller.abort();
      throw new Error("conexão encerrada");
    });
    const { state } = await run(workflow, mock, { signal: controller.signal });
    expect(state.extras!.personas).toEqual({ status: "PENDING" });
    expect(state.errors).toEqual({});

    await runPipeline(state, { ...fastOpts(provider()), prompts, workflow });
    expect(state.extras!.personas!.status).toBe("SUCCESS");
  });

  it("erro de um passo que saiu do workflow não fica no estado", async () => {
    const failing = provider(failWhen(named("riscos")));
    const { state } = await run(defaultWorkflow.add(step("riscos", ["prompt"])), failing);
    expect(state.errors).toHaveProperty("riscos");

    await runPipeline(state, fastOpts(failing));
    expect(state.errors).toEqual({});
  });

  it("onChange que troca partes do estado por cópias não perde documentos, status, histórias nem extras", async () => {
    const full = workflow.add(epicStep("estimativa", ["description"]));
    const { state } = await run(full, provider(), {
      concurrency: 3,
      onChange: (s) => {
        s.documents = { ...s.documents };
        s.status = { ...s.status };
        s.epics = s.epics.map((epic) => ({ ...epic, status: { ...epic.status } }));
      },
    });

    expect(Object.keys(state.documents)).toEqual(DOCUMENT_KINDS);
    expect(Object.values(state.status).every((status) => status === "SUCCESS")).toBe(true);
    expect(state.extras?.personas).toMatchObject({ status: "SUCCESS", content: { text: expect.any(String) } });
    for (const epic of state.epics) {
      expect(epic.status).toEqual({ bdd: "SUCCESS", userStories: "SUCCESS" });
      expect(epic.bdd).toBeDefined();
      expect(epic.userStories.length).toBeGreaterThan(0);
      expect(epic.extras?.estimativa?.status).toBe("SUCCESS");
    }
  });

  it.each<[string, Partial<PipelineOptions>, new (...args: any[]) => Error]>([
    ["concurrency inválida", { concurrency: 0 }, RangeError],
    ["sem modelo", { model: undefined }, MissingModelError],
    [
      "gerador próprio sem prompt no idioma",
      { locale: "en-US", profile: generateFrom(async () => ({})) },
      PromptLocaleNotAvailableError,
    ],
  ])("erro de uso em retryArtifact aparece antes de apagar: %s", async (_, options, error) => {
    const { state, mock } = await run(defaultWorkflow);
    state.model = undefined;
    const before = structuredClone(state);

    await expect(retryArtifact(state, { ...fastOpts(mock), ...options }, "expandedPrompt")).rejects.toThrow(error);
    expect(state).toEqual(before);
  });

  it("passo sem prompt é recusado antes de chamar o modelo", async () => {
    const mock = provider();
    await expect(runPipeline(newState(), { ...fastOpts(mock), workflow })).rejects.toThrow(PromptNotFoundError);
    expect(mock.calls).toHaveLength(0);
  });
});

describe("dependência entre passos por épico", () => {
  const workflow = defaultWorkflow
    .add(epicStep("um", ["description", "userStories"]))
    .add(epicStep("dois", ["description", "um"]))
    .add(epicStep("tres", ["description", "dois"]));
  const EPICS = ["A", "B", "C"];
  const ofEpic = (call: MockCall, name: string) => systemOf(call).includes(`épico ${name}`);

  it("cada um espera o anterior, mesmo com vagas sobrando", async () => {
    const events: string[] = [];
    const mock = new MockProvider(async (call) => {
      if (toolName(call) === "create_epics") return epicsReply(...EPICS.map((name) => epic(name)));
      const label = `${toolName(call)} ${EPICS.find((name) => ofEpic(call, name))}`;
      events.push(`início ${label}`);
      await new Promise((r) => setTimeout(r, 3));
      events.push(`fim ${label}`);
      return mark(call);
    });
    await run(workflow, mock, { concurrency: 20 });

    const chain = [BDD, STORIES, "um", "dois", "tres"];
    for (const name of EPICS) {
      for (let i = 1; i < chain.length; i++) {
        const previousEnd = events.indexOf(`fim ${chain[i - 1]} ${name}`);
        expect(previousEnd).toBeGreaterThan(-1);
        expect(events.indexOf(`início ${chain[i]} ${name}`)).toBeGreaterThan(previousEnd);
      }
    }
  });

  it("uma falha adia a cadeia toda daquele épico, que sai na execução seguinte", async () => {
    const { mock, failing } = flaky((call) => toolName(call) === "um" && ofEpic(call, "B"), ...EPICS);
    const { state } = await run(workflow, mock, { concurrency: 20 });
    const statuses = () => state.epics.map((e) => ["um", "dois", "tres"].map((kind) => e.extras?.[kind]?.status));
    const done = ["SUCCESS", "SUCCESS", "SUCCESS"];
    expect(statuses()).toEqual([done, ["FAILURE", undefined, undefined], done]);

    failing.on = false;
    const before = mock.calls.length;
    await runPipeline(state, { ...fastOpts(mock), prompts, workflow, concurrency: 20 });
    expect(mock.calls.slice(before).map(toolName)).toEqual(["um", "dois", "tres"]);
    expect(statuses()).toEqual([done, done, done]);
  });
});

describe("modelo, provedor e perfil por passo", () => {
  it("o modelo e o provedor do passo valem mais que os do pipeline", async () => {
    const own = provider();
    const workflow = defaultWorkflow.change("epics", { model: "maior", provider: own });
    const main = provider();
    await run(workflow, main);

    expect(own.calls.map((c) => [toolName(c), c.model])).toEqual([["create_epics", "maior"]]);
    expect(toolNames(main)).not.toContain("create_epics");
    expect(new Set(main.calls.map((c) => c.model))).toEqual(new Set(["m"]));
  });

  it("sem modelo no pipeline, basta todos os passos terem o seu", async () => {
    const workflow = defaultWorkflow.steps.reduce((w, s) => w.change(s.kind, { model: "x" }), defaultWorkflow);
    const state = baseState({ model: undefined });
    await runPipeline(state, { provider: provider(), retryDelayMs: 0, workflow });
    expect(state.errors).toEqual({});
  });

  it("perfil compact em um passo: campo a campo e só com o contexto anterior", async () => {
    const mock = provider();
    await run(defaultWorkflow.change("projectPlan", { profile: "compact" }), mock);

    const calls = callsOf(mock, DOCS[2]!);
    expect(calls.length).toBeGreaterThan(1);
    expect(systemOf(calls[0]!)).not.toContain("PROMPT-ORIGINAL");
    expect(contextOf(mock, DOCS[3]!)).toContain("PROMPT-ORIGINAL");
  });

  it("gerador do app é chamado direto, no passo ou no pipeline", async () => {
    const seen: string[] = [];
    const workflow = defaultWorkflow.add(step("personas", ["prompt"])).change("personas", {
      profile: async (generation) => {
        seen.push(generation.context);
        return { text: "do app" };
      },
    });
    const { state, names } = await run(workflow);

    expect(seen).toEqual(["PROMPT-ORIGINAL"]);
    expect(names).not.toContain("personas");
    expect(state.extras!.personas!.content).toEqual({ text: "do app" });
  });
});

describe("erros de montagem", () => {
  const withEpicStep = defaultWorkflow.add(epicStep("riscos", ["name"]));
  const add = (kind: string, uses = ["prompt"], extra: Partial<NewStep> = {}) =>
    defaultWorkflow.add(step(kind, uses, extra));

  it.each<[string, () => unknown, RegExp]>([
    ["kind repetido", () => add("epics"), /"epics" já existe/],
    ["kind repetido do app", () => add("a").add(step("a", ["prompt"])), /"a" já existe/],
    ["kind inválido", () => add("1a"), /inválido/],
    ["kind com dois-pontos", () => add("a:b"), /inválido/],
    ["kind reservado", () => add("features"), /reservado/],
    ["kind herdado de Object", () => add("constructor"), /reservado/],
    ["after inexistente", () => defaultWorkflow.add(step("a", ["prompt"]), { after: "x" }), /Não há o passo "x"/],
    ["before inexistente", () => defaultWorkflow.add(step("a", ["prompt"]), { before: "x" }), /Não há o passo "x"/],
    ["after e before", () => defaultWorkflow.add(step("a", ["prompt"]), { after: "bdd", before: "bdd" }), /só `after`/],
    ["change inexistente", () => defaultWorkflow.change("x", {}), /Não há o passo "x"/],
    ["remove inexistente", () => defaultWorkflow.remove("x"), /Não há o passo "x"/],
    ["uses inexistente", () => add("a", ["x"]), /"x", que não existe/],
    ["usesPrevious inexistente", () => defaultWorkflow.change("epics", { usesPrevious: ["x"] }), /não existe/],
    ["uses posterior", () => defaultWorkflow.change("expandedPrompt", { uses: ["projectPlan"] }), /não roda antes/],
    ["projeto cita passo por épico", () => add("a", ["bdd"]), /use "epics"/],
    ["uses vazio", () => add("a", []), /sem `uses`/],
    ["épico antes de epics", () => defaultWorkflow.add(epicStep("a", ["name"]), { before: "epics" }), /"epics" antes/],
    ["remover epics com passos por épico", () => defaultWorkflow.remove("epics"), /remova os passos por épico/],
    ["projeto entre passos por épico", () => withEpicStep.add(step("a", ["prompt"]), { after: "bdd" }), /entre passos/],
    ["change de kind", () => defaultWorkflow.change("bdd", { kind: "outro" }), /não muda `kind`/],
    ["change de scope", () => defaultWorkflow.change("bdd", { scope: "project" }), /não muda `kind` nem `scope`/],
    ["schema de epics", () => defaultWorkflow.change("epics", { schema: EpicListSchema.extend({}) }), /não pode mudar/],
    ["schema de userStories", () => defaultWorkflow.change("userStories", { schema: Note }), /não pode mudar/],
    ["schema sem campos do documento", () => defaultWorkflow.change("projectPlan", { schema: Note }), /section_title/],
    ["schema sem campos do bdd", () => defaultWorkflow.change("bdd", { schema: Note }), /features/],
    [
      "passo do pacote com outro formato",
      () => defaultWorkflow.remove("projectPlan").add(step("projectPlan", ["prompt"])),
      /precisa manter os campos/,
    ],
    ["passo sem uses", () => defaultWorkflow.change("epics", { uses: undefined }), /sem `uses`/],
    ["passo sem schema", () => defaultWorkflow.change("epics", { schema: undefined }), /sem `schema`/],
    ["passo sem name", () => defaultWorkflow.change("epics", { name: undefined }), /sem `name`/],
    ["schema que não é objeto", () => add("lista", ["prompt"], { schema: z.array(z.string()) }), /z\.object/],
  ])("%s", (_, build, message) => {
    expect(build).toThrow(WorkflowError);
    expect(build).toThrow(message);
  });
});
