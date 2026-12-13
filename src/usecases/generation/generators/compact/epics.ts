import type { Epic } from "../../../../domain/generation/types.js";
import { each, fresh, lower, upper } from "./text.js";
import type { Writer } from "./writer.js";

/**
 * BDD e histórias são pedidos por funcionalidade do épico, não pelo épico inteiro: pergunta estreita
 * rende mais itens e o modelo pequeno desvia menos do assunto.
 */
const topics = (epic: Epic) =>
  epic.features.length > 0
    ? epic.features.map((name) => ({ name, area: `${epic.name} - ${name}` }))
    : [{ name: epic.name, area: epic.name }];

export async function bdd(w: Writer, epic: Epic) {
  return {
    features: await each(topics(epic), async ({ name, area }) => {
      const actions = await w.items("actions", w.ask(`ÁREA: ${area}. LISTAR: ações do usuário. MÍNIMO: 3.`), 3);
      return {
        name,
        scenarios: await each(actions, async (action) => ({
          title: action,
          given: [`o usuário está na área "${epic.name}"`],
          when: [`o usuário ${lower(action.replace(/^(o )?usuário /i, ""))}`],
          then: [await w.text("result", w.ask(`AÇÃO: ${action}. RESULTADO NA TELA: 1 frase.`))],
        })),
      };
    }),
  };
}

export async function userStories(w: Writer, epic: Epic) {
  const wishes: string[] = [];
  for (const { area } of topics(epic)) {
    const found = await w.items("wishes", w.ask(`ÁREA: ${area}. LISTAR: desejos do usuário. MÍNIMO: 5.`), 5);
    wishes.push(...fresh(found, wishes));
  }
  return {
    user_stories: await each(wishes, async (wish) => {
      const action = lower(wish.replace(/^(eu )?quero /i, ""));
      const about = `PEDIDO: Quero ${action}.`;
      return {
        title: upper(action),
        description: `Como usuário, quero ${action}, na área "${epic.name}".`,
        acceptanceCriteria: (await w.items("criteria", w.ask(`${about} LISTAR: critérios. MÍNIMO: 3.`), 3)).join("\n"),
        subtasks: await w.items("subtasks", w.ask(`${about} LISTAR: tarefas de programação. MÍNIMO: 3.`), 3),
      };
    }),
  };
}
