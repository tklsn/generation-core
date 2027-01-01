import { describe, expect, it } from "vitest";
import {
  artifactToMarkdown,
  exportProject,
  getToolDefinition,
  IdentifiedProjectArchitectureSchema,
  importProject,
  type PipelineState,
  ProjectArchitectureSchema,
  runPipeline,
  toolFor,
  toStrictSchema,
} from "../src/index.js";
import { callsOf, fastOpts, fileOf, fullProject, mockEpics, newState, systemOf } from "./helpers.js";

const architecture = {
  section_title: "Arquitetura",
  content: "Visão",
  components: [{ name: "API", description: "Atende", technology: "Node" }],
  decisions: ["Monólito"],
};
const identified = {
  ...architecture,
  components: [{ ...architecture.components[0]!, id: "cmp-api" }],
};

async function projectWithId(): Promise<PipelineState> {
  const state = await fullProject();
  state.documents.projectArchitecture = structuredClone(identified);
  return state;
}

describe("id do componente da arquitetura", () => {
  it("não entra no JSON Schema enviado ao modelo", () => {
    const tool = getToolDefinition("sofia:starter:project-architecture")!;
    for (const parameters of [tool.parameters, toStrictSchema(tool), toolFor(ProjectArchitectureSchema).parameters]) {
      const { properties } = (parameters as any).properties.components.items;
      expect(Object.keys(properties)).toEqual(["name", "description", "technology"]);
    }
  });

  it("o schema do app aceita com e sem id, conserva o id e recusa id vazio", () => {
    expect(IdentifiedProjectArchitectureSchema.parse(architecture)).toEqual(architecture);
    expect(IdentifiedProjectArchitectureSchema.parse(identified)).toEqual(identified);
    const empty = { ...architecture, components: [{ ...architecture.components[0]!, id: "" }] };
    expect(IdentifiedProjectArchitectureSchema.safeParse(empty).success).toBe(false);
  });

  it.each([{ preserveIds: true }, { preserveIds: false }])("sai v4 e volta com o id (%o)", async (opts) => {
    const state = await projectWithId();
    const file = fileOf(state);
    expect(file.schemaVersion).toBe(4);
    expect(importProject(file, opts).documents.projectArchitecture).toEqual(identified);
  });

  it("sem id, continua v3", async () => {
    const state = await fullProject();
    state.documents.projectArchitecture = structuredClone(architecture);
    expect(exportProject(state).schemaVersion).toBe(3);
  });

  it("não aparece no Markdown, mas o id dos requisitos e o de listas do app aparecem", () => {
    expect(artifactToMarkdown(identified)).toBe(artifactToMarkdown(architecture));
    expect(artifactToMarkdown({ functional_requirements: [{ id: "RF-1", description: "Entrar" }] })).toContain("RF-1");
    expect(artifactToMarkdown({ components: [{ name: "Botão", id: "c-1" }] })).toContain("c-1");
  });

  it("não vai ao modelo no contexto dos passos seguintes e continua no estado", async () => {
    const systemWith = async (projectArchitecture: typeof architecture) => {
      const provider = mockEpics(["A"]);
      const state = newState();
      state.documents.projectArchitecture = structuredClone(projectArchitecture);
      state.status.projectArchitecture = "SUCCESS";
      const done = await runPipeline(state, fastOpts(provider));
      expect(done.documents.projectArchitecture).toEqual(projectArchitecture);
      return systemOf(callsOf(provider, "create_epics")[0]!);
    };
    const system = await systemWith(identified);
    expect(system).toContain('"technology":"Node"');
    expect(system).not.toContain("cmp-api");
    expect(system).toBe(await systemWith(architecture));
  });
});
