import type { PipelineState } from "../../../../domain/generation/types.js";
import { each, fresh } from "./text.js";
import type { Writer } from "./writer.js";

// Pedir 10 de uma vez faz o modelo girar em torno do mesmo item; 3 por área dá variedade.
export async function featureList({ ask, items, text }: Writer) {
  const areas = await items("areas", ask("LISTAR: áreas. MÍNIMO: 5."), 5);
  const names: string[] = [];
  for (const area of areas) {
    const found = await items("features", ask(`ÁREA: ${area}. LISTAR: funcionalidades. MÍNIMO: 3.`), 3);
    names.push(...fresh(found, names));
  }
  return each(names, async (name) => ({
    name,
    description: await text("feature", ask(`FUNÇÃO: ${name}. DESCREVER: 2 frases.`)),
  }));
}

export const DOCUMENTS: Record<string, (w: Writer, state: PipelineState) => Promise<unknown>> = {
  expandedPrompt: async (w) => ({
    overview: await w.text("overview", w.ask("DESCREVER: 3 frases.")),
    features: await featureList(w),
    flows: await w.items("flows", w.ask("LISTAR: fluxos do usuário, com passos. MÍNIMO: 4."), 4),
    suggestions: await w.items("suggestions", w.ask("LISTAR: melhorias. MÍNIMO: 4."), 4),
  }),
  requirementDocument: async (w, state) => {
    const features = state.documents.expandedPrompt?.features ?? (await featureList(w));
    const quality = await w.items("quality", w.ask("LISTAR: requisitos de qualidade. MÍNIMO: 5."), 5);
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
    content: await w.text("overview", w.ask("DESCREVER PLANO: 3 frases.")),
    tasks: await w.items("tasks", w.ask("LISTAR: tarefas de desenvolvimento. MÍNIMO: 8."), 8),
    deliverables: await w.items("deliverables", w.ask("LISTAR: entregas. MÍNIMO: 5."), 5),
    milestones: await w.items("milestones", w.ask("LISTAR: marcos. MÍNIMO: 4."), 4),
  }),
  projectScope: async (w, state) => {
    const features = state.documents.expandedPrompt?.features ?? (await featureList(w));
    return {
      section_title: "Escopo do projeto",
      content: state.documents.expandedPrompt?.overview ?? (await w.text("overview", w.ask("DESCREVER: 3 frases."))),
      in_scope: features.map((f) => f.name),
      out_of_scope: await w.items("outOfScope", w.ask("LISTAR: itens fora da versão 1. MÍNIMO: 4."), 4),
      assumptions: await w.items("assumptions", w.ask("LISTAR: premissas. MÍNIMO: 4."), 4),
    };
  },
  projectArchitecture: async (w) => {
    const parts = await w.items("components", w.ask("LISTAR: partes técnicas. MÍNIMO: 4."), 4);
    return {
      section_title: "Arquitetura",
      content: await w.text("overview", w.ask("DESCREVER ARQUITETURA: 3 frases.")),
      components: await each(parts, async (name) => ({
        name,
        description: await w.text("component", w.ask(`parte: ${name}. FINALIDADE: 1 frase.`)),
        // O modelo inventa a tecnologia (repetia o mesmo produto em toda parte): fica para quem revisar.
        technology: "A definir",
      })),
      decisions: await w.items("decisions", w.ask("LISTAR: decisões técnicas, com o motivo. MÍNIMO: 3."), 3),
    };
  },
  epics: async (w) => {
    const names = await w.items("areas", w.ask("LISTAR: áreas. MÍNIMO: 5."), 5);
    return {
      epics: await each(names, async (name) => ({
        name,
        description: await w.text("area", w.ask(`área: ${name}. FINALIDADE: 2 frases.`)),
        features: await w.items("features", w.ask(`ÁREA: ${name}. LISTAR: funcionalidades. MÍNIMO: 3.`), 3),
      })),
    };
  },
};
