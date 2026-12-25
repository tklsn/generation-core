import type { PipelineState } from "../../../../domain/generation/types.js";
import { each, fresh } from "./text.js";
import type { Writer } from "./writer.js";

// Pedir 10 de uma vez faz o modelo girar em torno do mesmo item; 3 por área dá variedade.
async function featureList({ items, text }: Writer) {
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

/** O modelo não sabe priorizar: vale a ordem em que ele listou (o essencial vem primeiro). */
function priorityByOrder(index: number) {
  if (index < 5) return "alta";
  if (index < 10) return "média";
  return "baixa";
}

export const DOCUMENTS: Record<string, (writer: Writer, state: PipelineState) => Promise<unknown>> = {
  expandedPrompt: async (writer) => ({
    overview: await writer.text("overview", "DESCREVER: 3 frases."),
    features: await featureList(writer),
    flows: await writer.items("flows", "LISTAR: fluxos do usuário, com passos.", 4),
    suggestions: await writer.items("suggestions", "LISTAR: melhorias.", 4),
  }),
  requirementDocument: async (writer, state) => {
    const features = state.documents.expandedPrompt?.features ?? (await featureList(writer));
    const quality = await writer.items("quality", "LISTAR: requisitos de qualidade.", 5);
    return {
      section_title: "Requisitos",
      functional_requirements: features.map((f, i) => ({
        id: `RF-${i + 1}`,
        description: `${f.name}: ${f.description}`,
        priority: priorityByOrder(i),
      })),
      non_functional_requirements: quality.map((description, i) => ({
        id: `RNF-${i + 1}`,
        description,
        category: "qualidade",
      })),
    };
  },
  projectPlan: async (writer) => ({
    section_title: "Plano do projeto",
    content: await writer.text("overview", "DESCREVER PLANO: 3 frases."),
    tasks: await writer.items("tasks", "LISTAR: tarefas de desenvolvimento.", 8),
    deliverables: await writer.items("deliverables", "LISTAR: entregas.", 5),
    milestones: await writer.items("milestones", "LISTAR: marcos.", 4),
  }),
  projectScope: async (writer, state) => {
    const features = state.documents.expandedPrompt?.features ?? (await featureList(writer));
    return {
      section_title: "Escopo do projeto",
      content: state.documents.expandedPrompt?.overview ?? (await writer.text("overview", "DESCREVER: 3 frases.")),
      in_scope: features.map((f) => f.name),
      out_of_scope: await writer.items("outOfScope", "LISTAR: itens fora da versão 1.", 4),
      assumptions: await writer.items("assumptions", "LISTAR: premissas.", 4),
    };
  },
  projectArchitecture: async (writer) => {
    const parts = await writer.items("components", "LISTAR: partes técnicas.", 4);
    return {
      section_title: "Arquitetura",
      content: await writer.text("overview", "DESCREVER ARQUITETURA: 3 frases."),
      components: await each(parts, async (name) => ({
        name,
        description: await writer.text("component", `parte: ${name}. FINALIDADE: 1 frase.`),
        // O modelo inventa a tecnologia (repetia o mesmo produto em toda parte): fica para quem revisar.
        technology: "A definir",
      })),
      decisions: await writer.items("decisions", "LISTAR: decisões técnicas, com o motivo.", 3),
    };
  },
  epics: async (writer) => {
    const names = await writer.items("areas", "LISTAR: áreas.", 5);
    return {
      epics: await each(names, async (name) => ({
        name,
        description: await writer.text("area", `área: ${name}. FINALIDADE: 2 frases.`),
        features: await writer.items("features", `ÁREA: ${name}. LISTAR: funcionalidades.`, 3),
      })),
    };
  },
};
