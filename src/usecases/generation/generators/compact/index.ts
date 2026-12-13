import { describeIssues } from "../../../../ports/generation/structured.js";
import { IncompleteResponseError } from "../../../../domain/errors.js";
import { validate } from "../../validate.js";
import type { Generator } from "../types.js";
import { DOCUMENTS } from "./documents.js";
import { bdd, userStories } from "./epics.js";
import { writer } from "./writer.js";

export { parseLines } from "./text.js";

/**
 * Perfil "compact", para modelo minúsculo (medido com granite4:350m). Ele não preenche JSON nem segue
 * instrução longa, mas continua bem um exemplo resolvido. Então cada chamada é uma pergunta curta em texto
 * puro, com exemplo de outro assunto; o código monta o objeto e garante um mínimo de itens (sem máximo).
 */

/** Gera o artefato do passo a partir de várias perguntas curtas; o objeto ainda passa pela validação do schema. */
export const generateCompact: Generator = async ({ state, step, model, provider, onUsage }) => {
  const w = writer((messages) => provider.chat(messages, model, () => {}, onUsage), state);
  let value: unknown;
  if (!step.epicId) value = await DOCUMENTS[step.kind]!(w, state);
  else {
    const epic = state.epics.find((e) => e.id === step.epicId)!;
    value = await (step.kind === "bdd" ? bdd(w, epic) : userStories(w, epic));
  }
  const result = validate(step.schema, value);
  if (result.ok) return result.value;
  throw new IncompleteResponseError(describeIssues(result.issues));
};
