import { expect, it } from "vitest";
import * as z from "zod";
import { createState, defaultWorkflow, MockProvider, runPipeline } from "../src/index.js";
import { systemOf, toolName } from "./helpers.js";

/** O código de docs/como-expandir.md, igual ao de lá, salvo os imports e o provedor. */
it("os exemplos do guia: o das personas e o do roadmap", async () => {
  const Personas = z.object({
    personas: z.array(z.object({ name: z.string().min(1), goal: z.string().min(1) })).min(1),
  });

  const workflow = defaultWorkflow
    .add(
      {
        kind: "personas",
        scope: "project",
        schema: Personas,
        prompt: { header: "%{context}%\n\nDescreva as personas do produto.\n\n%{general_instructions}%" },
        uses: ["prompt", "expandedPrompt"],
      },
      { after: "expandedPrompt" },
    )
    .change("epics", (step) => ({
      uses: [...step.uses, "personas"],
      usesPrevious: [...(step.usesPrevious ?? []), "personas"],
    }))
    .remove("projectPlan");

  const provider = new MockProvider();
  const state = createState({ title: "Meu app", prompt: "controle de gastos pessoais", model: "gpt-5.4-mini" });

  await runPipeline(state, { provider, workflow });

  const personas = state.extras?.personas?.content as z.infer<typeof Personas> | undefined;
  const status = state.extras?.personas?.status; // "SUCCESS"

  expect(state.errors).toEqual({});
  expect(status).toBe("SUCCESS");
  expect(personas?.personas).toHaveLength(1);
  expect(state.documents.projectPlan).toBeUndefined();
  const contextOf = (name: string) => systemOf(provider.calls.find((call) => toolName(call) === name)!);
  expect(provider.calls.map(toolName)).not.toContain("generate_project_plan_section");
  expect(contextOf("personas")).toContain("controle de gastos pessoais");
  expect(contextOf("personas")).toContain(JSON.stringify(state.documents.expandedPrompt));
  expect(contextOf("create_epics")).toContain(JSON.stringify(personas));

  const callsBefore = provider.calls.length;
  const Roadmap = z.object({
    phases: z.array(z.object({ name: z.string().min(1), epics: z.array(z.string().min(1)).min(1) })).min(1),
  });

  const withRoadmap = workflow.add({
    kind: "roadmap",
    scope: "project",
    schema: Roadmap,
    prompt: { header: "%{context}%\n\nDivida os épicos em fases.\n\n%{general_instructions}%" },
    uses: ["epics"],
  });

  await runPipeline(state, { provider, workflow: withRoadmap });
  const roadmap = state.extras?.roadmap?.content as z.infer<typeof Roadmap> | undefined;

  expect(roadmap?.phases).toHaveLength(1);
  expect(provider.calls.slice(callsBefore).map(toolName)).toEqual(["roadmap"]);
  const [epic] = state.epics;
  const context = contextOf("roadmap");
  expect(context).toContain(epic!.name);
  expect(context).toContain(epic!.userStories[0]!.title);
  expect(context).not.toContain(JSON.stringify(epic!.bdd));
});
