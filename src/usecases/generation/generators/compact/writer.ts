import { IncompleteResponseError } from "../../../../domain/errors.js";
import type { ChatMessage, PipelineState } from "../../../../domain/generation/types.js";
import { SHOTS, type Shot, type Topic } from "./shots.js";
import { fresh, lower, parseLines } from "./text.js";

type Say = (messages: ChatMessage[]) => Promise<string>;

/** Do pedido do usuário, só o começo: o modelo pequeno se perde em texto longo. */
const MAX_IDEA_LENGTH = 300;

export function createWriter(say: Say, state: PipelineState) {
  const idea = state.prompt.length > MAX_IDEA_LENGTH ? `${state.prompt.slice(0, MAX_IDEA_LENGTH)}…` : state.prompt;
  const app = `sistema de ${lower(idea.replace(/^(um |uma )?(app|aplicativo|sistema) (de |para )?/i, ""))}`;
  const language = /^pt/i.test(state.language) ? "" : ` Responda no idioma ${state.language}.`;

  /** Pergunta em formato de brevidade (campos fixos, como em fraseologia de aviação): "SIS: x. ÁREA: y. LISTAR: n." */
  const ask = (request: string) => `SIS: ${app}. ${request}`;

  const send = async (shots: Shot[], question: string) => {
    const answer = await say([
      ...shots.flatMap<ChatMessage>(([q, a]) => [
        { role: "user", content: q },
        { role: "assistant", content: a },
      ]),
      { role: "user", content: question + language },
    ]);
    // Modelos nano tratam o rótulo "SIS:" como nome do produto ("O SIS é um sistema…").
    return answer.replace(/\bSIS\b/g, "sistema");
  };

  /**
   * Todos os itens que o modelo der, sem teto. `min` vai na pergunta e é só o piso: abaixo dele, pede mais,
   * informando o que já veio, até o modelo não ter nada novo. Sem nenhum item, falha (o pipeline retenta).
   */
  async function items(topic: Topic, request: string, min: number): Promise<string[]> {
    const question = ask(`${request} MÍNIMO: ${min}.`);
    const shots = SHOTS[topic] as Shot[];
    const found = parseLines(await send(shots, question), shots);
    while (found.length < min) {
      const known = found.length > 0 ? `: ${found.join("; ")}` : "";
      const more = fresh(parseLines(await send(shots, `${question} SEM REPETIR${known}.`), shots), found);
      if (more.length === 0) break;
      found.push(...more);
    }
    if (found.length === 0) throw new IncompleteResponseError(`nenhum item para "${topic}"`);
    return found;
  }

  async function text(topic: Topic, request: string): Promise<string> {
    const answer = (await send(SHOTS[topic] as Shot[], ask(request))).trim().split(/\n\s*\n/)[0]!;
    const value = answer.replace(/\s*\n\s*/g, " ").trim();
    if (!value) throw new IncompleteResponseError(`resposta vazia para "${topic}"`);
    return value;
  }

  return { items, text };
}

export type Writer = ReturnType<typeof createWriter>;
