import type { PipelineState } from "../../../../domain/generation/types.js";
import { each, fresh } from "./text.js";
import type { Writer } from "./writer.js";

// Pedir 10 de uma vez faz o modelo girar em torno do mesmo item; 3 por área dá variedade.
export async function featureList({ items, text }: Writer) {
  const areas = await items("areas", "LISTAR: áreas.", 5);
  const names: string[] = [];
  for (const area of areas) {
    const found = await items("features", `ÁREA: ${area}. LISTAR: funcionalidades.`, 3);
    names.push(...fresh(found, names));
  }
  return each(names, async (name) => ({
    name,
    description: await text("feature", `FUNÇÃO: ${name}. DESCREVER: 2 frases.`),
  }));
}

export const DOCUMENTS: Record<string, (w: Writer, state: PipelineState) => Promise<unknown>> = {
  expandedPrompt: async (w) => ({
    overview: await w.text("overview", "DESCREVER: 3 frases."),
    features: await featureList(w),
    flows: await w.items("flows", "LISTAR: fluxos do usuário, com passos.", 4),
    suggestions: await w.items("suggestions", "LISTAR: melhorias.", 4),
  }),
  requirementDocument: async (w, state) => {
    const features = state.documents.expandedPrompt?.features ?? (await featureList(w));
    const quality = await w.items("quality", "LISTAR: requisitos de qualidade.", 5);
    return {
      section_title: "Requisitos",
      functional_requirements: features.map((f, i) => ({
        id: `RF-${i + 1}`,
        description: `${f.name}: ${f.description}`,
        // O modelo não sabe priorizar: segue a ordem em que listou (o essencial vem primeiro).
        priority: i < 5 ? "alta" : i < 10 ? "média" : "baixa",
      })),
      non_functional_requirements: quality.map((description, i) => ({
        id: `RNF-${i + 1}`,
        description,
        category: "qualidade",
      })),
    };
  },
  projectPlan: async (w) => ({
    section_title: "Plano do projeto",
    content: await w.text("overview", "DESCREVER PLANO: 3 frases."),
    tasks: await w.items("tasks", "LISTAR: tarefas de desenvolvimento.", 8),
    deliverables: await w.items("deliverables", "LISTAR: entregas.", 5),
    milestones: await w.items("milestones", "LISTAR: marcos.", 4),
  }),
  projectScope: async (w, state) => {
    const features = state.documents.expandedPrompt?.features ?? (await featureList(w));
    return {
      section_title: "Escopo do projeto",
      content: state.documents.expandedPrompt?.overview ?? (await w.text("overview", "DESCREVER: 3 frases.")),
      in_scope: features.map((f) => f.name),
      out_of_scope: await w.items("outOfScope", "LISTAR: itens fora da versão 1.", 4),
      assumptions: await w.items("assumptions", "LISTAR: premissas.", 4),
    };
  },
  projectArchitecture: async (w) => {
    const parts = await w.items("components", "LISTAR: partes técnicas.", 4);
    return {
      section_title: "Arquitetura",
      content: await w.text("overview", "DESCREVER ARQUITETURA: 3 frases."),
      components: await each(parts, async (name) => ({
        name,
        description: await w.text("component", `parte: ${name}. FINALIDADE: 1 frase.`),
        // O modelo inventa a tecnologia (repetia o mesmo produto em toda parte): fica para quem revisar.
        technology: "A definir",
      })),
      decisions: await w.items("decisions", "LISTAR: decisões técnicas, com o motivo.", 3),
    };
  },
  epics: async (w) => {
    const names = await w.items("areas", "LISTAR: áreas.", 5);
    return {
      epics: await each(names, async (name) => ({
        name,
        description: await w.text("area", `área: ${name}. FINALIDADE: 2 frases.`),
        features: await w.items("features", `ÁREA: ${name}. LISTAR: funcionalidades.`, 3),
      })),
    };
  },
};
