// Converte o JSON de um artefato (como o modelo devolve) em Markdown legível.
// Portado de deck/src/core/composables/useProjectExport.ts; usado pelo export
// Markdown do D.E.C.K e pela importação no Sofia (que exibe Markdown).

export const FIELD_LABELS: Record<string, string> = {
  overview: "Visão Geral",
  features: "Funcionalidades",
  flows: "Fluxos do Sistema",
  suggestions: "Sugestões",
  content: "Descrição",
  items: "Itens",
  functional_requirements: "Requisitos Funcionais",
  non_functional_requirements: "Requisitos Não Funcionais",
  tasks: "Tarefas",
  deliverables: "Entregas",
  milestones: "Marcos",
  in_scope: "Dentro do Escopo",
  out_of_scope: "Fora do Escopo",
  assumptions: "Premissas",
  components: "Componentes",
  decisions: "Decisões de Arquitetura",
  points: "Pontos Essenciais",
  questions: "Questões",
  key_concepts: "Conceitos-Chave",
  epics: "Épicos",
  screens: "Telas",
  acceptance_criteria: "Critérios de Aceite",
  stories: "User Stories",
  scenarios: "Cenários",
};

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/**
 * JSON de artefato → Markdown. Texto que não é um objeto JSON volta como está
 * (ex.: um documento que já é Markdown).
 */
export function artifactToMarkdown(content: string): string {
  let obj: unknown;
  try {
    obj = JSON.parse(content);
  } catch {
    return content;
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return content;

  const record = obj as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.section_title === "string") lines.push(`### ${record.section_title}\n`);

  for (const [key, value] of Object.entries(record)) {
    if (key === "section_title" || value === null || value === "" || (Array.isArray(value) && value.length === 0))
      continue;
    lines.push(`\n**${FIELD_LABELS[key] ?? key.replace(/_/g, " ")}**\n`);
    if (typeof value === "string") {
      lines.push(value);
    } else if (isStringArray(value)) {
      lines.push(value.map((v) => `- ${v}`).join("\n"));
    } else if (Array.isArray(value)) {
      for (const item of value as Record<string, unknown>[]) {
        const itemTitle = item.title ?? item.name;
        if (itemTitle) lines.push(`\n#### ${itemTitle}\n`);
        if (item.description) lines.push(String(item.description));
        for (const [subKey, subVal] of Object.entries(item)) {
          if (isStringArray(subVal) && subVal.length > 0) {
            lines.push(`\n_${FIELD_LABELS[subKey] ?? subKey}_\n`);
            lines.push(subVal.map((v) => `- ${v}`).join("\n"));
          }
        }
      }
    }
  }
  return lines.join("\n");
}
