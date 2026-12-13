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
  given: "Dado",
  when: "Quando",
  then: "Então",
  id: "ID",
  priority: "Prioridade",
  category: "Categoria",
  technology: "Tecnologia",
};

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isEmpty = (v: unknown) => v === null || v === "" || (Array.isArray(v) && v.length === 0);
const bullets = (list: string[]) => list.map((v) => `- ${v}`).join("\n");
const labelOf = (key: string) => FIELD_LABELS[key] ?? key.replace(/_/g, " ");

/** Um item de lista: título, descrição e os demais campos; listas de objetos descem um nível. */
function itemLines(item: Record<string, unknown>, level: number): string[] {
  const lines: string[] = [];
  // Item sem título nem nome (requisitos) usa o id, para a descrição não vir antes dele.
  const titleKey = item.title ? "title" : item.name ? "name" : "id";
  const title = item[titleKey];
  if (typeof title === "string" && title) lines.push(`\n${"#".repeat(Math.min(level, 6))} ${title}\n`);
  if (typeof item.description === "string" && item.description)
    // Sem título, a linha em branco impede o texto de grudar no campo do item anterior.
    lines.push(lines.length ? item.description : `\n${item.description}`);
  for (const [key, value] of Object.entries(item)) {
    if (key === titleKey || key === "description" || isEmpty(value)) continue;
    if (isStringArray(value)) lines.push(`\n_${labelOf(key)}_\n`, bullets(value));
    else if (Array.isArray(value)) {
      lines.push(`\n_${labelOf(key)}_\n`);
      for (const child of value) lines.push(...itemLines(child as Record<string, unknown>, level + 1));
    } else if (typeof value === "object") lines.push(...itemLines(value as Record<string, unknown>, level + 1));
    else lines.push(`\n_${labelOf(key)}_: ${String(value as string | number | boolean)}`);
  }
  return lines;
}

/**
 * Artefato (objeto tipado ou o JSON em string) → Markdown. Texto que não é um objeto JSON volta como está
 * (ex.: um documento que já é Markdown).
 */
export function artifactToMarkdown(content: string | object): string {
  let obj: unknown = content;
  if (typeof content === "string") {
    try {
      obj = JSON.parse(content);
    } catch {
      return content;
    }
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj))
    return typeof content === "string" ? content : JSON.stringify(content);

  const record = obj as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.section_title === "string") lines.push(`### ${record.section_title}\n`);

  for (const [key, value] of Object.entries(record)) {
    if (key === "section_title" || isEmpty(value)) continue;
    lines.push(`\n**${labelOf(key)}**\n`);
    if (typeof value === "string") lines.push(value);
    else if (isStringArray(value)) lines.push(bullets(value));
    else if (Array.isArray(value)) {
      for (const item of value) lines.push(...itemLines(item as Record<string, unknown>, 4));
    }
  }
  return lines.join("\n");
}
