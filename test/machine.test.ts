import { describe, expect, it } from "vitest";
import { transition } from "../src/domain/generation/machine.js";

describe("máquina de estados", () => {
  it("START vale para passo novo, falho ou interrompido", () => {
    for (const from of [undefined, "PENDING", "FAILURE", "SKIPPED", "DOING"] as const) {
      expect(transition(from, "START")).toBe("DOING");
    }
  });

  it("só termina o que está em andamento; RESET vale sempre", () => {
    expect(transition("DOING", "SUCCEED")).toBe("SUCCESS");
    expect(transition("DOING", "FAIL")).toBe("FAILURE");
    expect(transition("SUCCESS", "RESET")).toBe("PENDING");
    expect(() => transition("SUCCESS", "START")).toThrow("Transição inválida");
    expect(() => transition("PENDING", "SUCCEED")).toThrow("Transição inválida");
  });
});
