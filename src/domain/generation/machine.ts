import type { AIStatus } from "./types.js";

export type StepEvent = "START" | "SUCCEED" | "FAIL" | "RESET";

const TRANSITIONS: Record<StepEvent, { allowed: (from: AIStatus | undefined) => boolean; to: AIStatus }> = {
  // Tudo que não terminou pode (re)começar: nunca rodou, falhou, ficou em DOING ou veio vazio do banco.
  START: { allowed: (from) => from !== "SUCCESS", to: "DOING" },
  SUCCEED: { allowed: (from) => from === "DOING", to: "SUCCESS" },
  FAIL: { allowed: (from) => from === "DOING", to: "FAILURE" },
  RESET: { allowed: () => true, to: "PENDING" },
};

/** Único lugar que decide o status de um passo. */
export function transition(status: AIStatus | undefined, event: StepEvent): AIStatus {
  const { allowed, to } = TRANSITIONS[event];
  if (!allowed(status)) throw new Error(`Transição inválida: ${event} a partir de ${status}`);
  return to;
}
