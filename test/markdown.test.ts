import { describe, expect, it } from "vitest";
import { artifactToMarkdown } from "../src/index.js";

describe("artifactToMarkdown", () => {
  it("converte o JSON de um documento em Markdown", () => {
    const md = artifactToMarkdown(
      JSON.stringify({
        section_title: "Escopo",
        overview: "Um app de tarefas.",
        in_scope: ["login", "listas"],
        features: [{ name: "Lembretes", description: "Avisa no horário.", flows: ["criar", "receber"] }],
        vazio: [],
      }),
    );
    expect(md).toContain("### Escopo");
    expect(md).toContain("**Visão Geral**\n\nUm app de tarefas.");
    expect(md).toContain("**Dentro do Escopo**\n\n- login\n- listas");
    expect(md).toContain("#### Lembretes\n\nAvisa no horário.");
    expect(md).toContain("_Fluxos do Sistema_\n\n- criar\n- receber");
    expect(md).not.toContain("vazio");
  });

  it("não perde os cenários do BDD nem os campos curtos dos requisitos", () => {
    const md = artifactToMarkdown(
      JSON.stringify({
        features: [{ name: "Login", scenarios: [{ title: "Senha errada", given: ["G"], when: ["W"], then: ["T"] }] }],
        functional_requirements: [{ id: "RF-1", description: "Entrar", priority: "alta" }],
      }),
    );
    expect(md).toContain("##### Senha errada");
    expect(md).toContain("_Então_\n\n- T");
    expect(md).toContain("_ID_: RF-1");
    expect(md).toContain("_Prioridade_: alta");
  });

  it("texto que não é objeto JSON volta igual", () => {
    expect(artifactToMarkdown("# Já é Markdown")).toBe("# Já é Markdown");
    expect(artifactToMarkdown("[1,2]")).toBe("[1,2]");
  });
});
