import { describe, expect, it } from "vitest";
import {
  PromptLocaleNotAvailableError,
  PromptNotFoundError,
  getPrompt,
  getToolDefinition,
  listPromptKeys,
} from "../src/index.js";

const STARTER_KEYS = [
  "sofia:starter:epic-map",
  "sofia:starter:expand-prompt",
  "sofia:starter:map-bdd",
  "sofia:starter:project-architecture",
  "sofia:starter:project-plan",
  "sofia:starter:project-scope",
  "sofia:starter:requirement-document",
  "sofia:starter:user-stories",
];

describe("prompts pt-BR", () => {
  it("tem os 8 prompts do pipeline, cada um com tool definition", () => {
    expect(listPromptKeys().sort()).toEqual(STARTER_KEYS);
    for (const key of STARTER_KEYS) {
      expect(getToolDefinition(key), key).toBeDefined();
    }
  });

  it("injeta contexto, a instrução de idioma e o pedido de detalhe", () => {
    const text = getPrompt("sofia:starter:requirement-document", {
      context: "CONTEXTO-XYZ",
      general_instructions: "IDIOMA-ABC",
      lang: "en",
    });
    expect(text).toContain("CONTEXTO-XYZ");
    expect(text).toContain("IDIOMA-ABC");
    expect(text).toContain("Seja extremamente detalhado");
    expect(text).not.toMatch(/em markdown/i);
    expect(text).not.toContain("%{");
  });

  it("não altera o material do usuário", () => {
    const context = "Exportar relatórios em markdown e em PDF.\n\n\n\nResponda em markdown. Usar %{lang}% no modelo.";
    for (const key of listPromptKeys()) {
      const text = getPrompt(key, { context, general_instructions: "IDIOMA", lang: "pt-BR" });
      expect(text, key).toContain(context);
      // A saída é JSON em uma mensagem só: pedir Markdown ou prometer outras mensagens confunde o modelo.
      expect(text.replace(context, ""), key).not.toMatch(/markdown|próximas mensagens|mensagem diferente|\\n/i);
    }
  });

  it("en-US ainda não existe: erro claro, sem fallback silencioso", () => {
    expect(() => getPrompt("sofia:starter:epic-map", {}, "en-US")).toThrow(PromptLocaleNotAvailableError);
  });

  it("chave desconhecida lança PromptNotFoundError", () => {
    expect(() => getPrompt("sofia:starter:nao-existe", {})).toThrow(PromptNotFoundError);
  });
});
