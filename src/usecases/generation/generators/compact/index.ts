import { IncompleteResponseError } from "../../../../domain/errors.js";
import { describeIssues } from "../../../../json.js";
import { validate } from "../../validate.js";
import type { Generator } from "../types.js";
import { DOCUMENTS } from "./documents.js";
import { bdd, userStories } from "./epics.js";
import { createWriter } from "./writer.js";

/**
 * Perfil "compact", para modelo minúsculo (medido com granite4:350m). Ele não preenche JSON nem segue
 * instrução longa, mas continua bem um exemplo resolvido. Então cada chamada é uma pergunta curta em texto
 * puro, com exemplo de outro assunto; o código monta o objeto e garante um mínimo de itens (sem máximo).
 */
export const generateCompact: Generator = async ({ state, step, model, provider, onUsage }) => {
  const writer = createWriter((messages) => provider.chat(messages, model, () => {}, onUsage), state);
  let value: unknown;
  if (!step.epicId) value = await DOCUMENTS[step.kind]!(writer, state);
  else {
    const epic = state.epics.find((e) => e.id === step.epicId)!;
    value = await (step.kind === "bdd" ? bdd(writer, epic) : userStories(writer, epic));
  }
  const result = validate(step.schema, value);
  if (result.ok) return result.value;
  throw new IncompleteResponseError(describeIssues(result.issues));
};
