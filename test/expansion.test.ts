import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  askModel,
  generateArtifact,
  generateFrom,
  type MockCall,
  MockProvider,
  type OutputIssue,
  type PromptCatalog,
  type TextFilter,
} from "../src/index.js";
import { fastOpts, systemOf, toolName } from "./helpers.js";

const prompts: PromptCatalog = { version: "app-1", get: () => ({ header: "Liste: %{context}%" }) };

const ListSchema = z.object({
  total: z.number(),
  itens: z.array(z.object({ nome: z.string().min(1), notas: z.array(z.string().min(1)) })).min(1),
});
type List = z.infer<typeof ListSchema>;

const item = (nome: string, ...notas: string[]) => ({ nome, notas });

/** Responde o artefato com `draft` e cada pedido de reparo com o próximo valor de `fixes` (o último se repete). */
function scripted(draft: unknown, ...fixes: unknown[]) {
  let next = 0;
  const provider = new MockProvider((call) => {
    if (toolName(call) !== "corrigir_trecho") return JSON.stringify(draft);
    return JSON.stringify({ value: fixes[Math.min(next++, fixes.length - 1)] });
  });
  const repairs = () => provider.calls.filter((call) => toolName(call) === "corrigir_trecho");
  return { provider, repairs };
}

const request = (provider: MockProvider) => ({
  ...fastOpts(provider),
  promptRef: "app:lista",
  context: "C",
  prompts,
  schema: ListSchema,
});

const lastMessage = (call: MockCall) => call.messages.at(-1)!.content;

describe("check do app", () => {
  const wrongTotal = ({ total, itens }: List): OutputIssue[] =>
    total === itens.length ? [] : [{ path: ["total"], message: "não bate com os itens" }];

  const refused = ({ itens }: List): OutputIssue[] =>
    itens.flatMap(({ nome }, i) => (nome === "ruim" ? [{ path: ["itens", i, "nome"], message: "é ruim" }] : []));

  it("refaz só o campo apontado", async () => {
    const { provider, repairs } = scripted({ total: 5, itens: [item("a")] }, 1);
    const { value } = await generateArtifact({ ...request(provider), check: wrongTotal });

    expect(value).toEqual({ total: 1, itens: [item("a")] });
    expect(provider.calls).toHaveLength(2);
    expect(lastMessage(repairs()[0]!)).toContain('«total» veio com problema: campo "total" não bate com os itens');
  });

  it("descarta o item que não se conserta", async () => {
    const draft = { total: 3, itens: [item("ruim"), item("boa"), item("ruim", "outra")] };
    const { provider, repairs } = scripted(draft, item("ruim"));
    const { value } = await generateArtifact({ ...request(provider), check: refused });

    expect(value.itens).toEqual([item("boa")]);
    expect(repairs()).toHaveLength(6);
  });

  it("na última rodada, descarta o item recusado pelo schema e o que só então o check recusa", async () => {
    const draft = { total: 3, itens: [item(""), item("boa"), item("")] };
    let asked = 0;
    const provider = new MockProvider((call) => {
      if (toolName(call) !== "corrigir_trecho") return JSON.stringify(draft);
      // O último item só passa pelo schema, ainda ruim, na última rodada.
      const isLastItem = lastMessage(call).includes("«itens[2]»");
      return JSON.stringify({ value: isLastItem && ++asked === 3 ? item("ruim") : item("") });
    });
    const { value } = await generateArtifact({ ...request(provider), check: refused, maxRetries: 0 });
    expect(value.itens).toEqual([item("boa")]);
  });

  it("com caminho vazio, tenta o passo inteiro de novo", async () => {
    const { provider, repairs } = scripted({ total: 1, itens: [item("a")] });
    const check = () => [{ path: [], message: "incoerente" }];

    await expect(generateArtifact({ ...request(provider), check })).rejects.toThrow("incoerente");
    expect(provider.calls).toHaveLength(3);
    expect(repairs()).toHaveLength(0);
    expect(lastMessage(provider.calls[1]!)).toContain("incoerente");
  });

  it("não roda enquanto o schema não passa", async () => {
    const seen: List[] = [];
    const { provider } = scripted({ total: 1, itens: [item("")] }, item("a"));
    const check = (value: List) => {
      seen.push(value);
      return [];
    };
    await generateArtifact({ ...request(provider), check });
    expect(seen).toEqual([{ total: 1, itens: [item("a")] }]);
  });
});

describe("filtros de texto", () => {
  const noSecret: TextFilter = (text) => (text.includes("segredo") ? "cita um segredo" : undefined);

  it("valem para o texto aninhado e para o trecho refeito", async () => {
    const draft = { total: 1, itens: [item("a", "o segredo")] };
    const { provider, repairs } = scripted(draft, item("a", "outro segredo"), item("a", "nada"));
    const { value } = await generateArtifact({ ...request(provider), filters: [noSecret] });

    expect(value.itens).toEqual([item("a", "nada")]);
    expect(repairs()).toHaveLength(2);
    expect(lastMessage(repairs()[0]!)).toContain('campo "itens[0].notas[0]" cita um segredo');
  });

  it("somam-se ao detector de lixo do pacote", async () => {
    const draft = { total: 2, itens: [item("<nome>"), item("segredo")] };
    const { provider, repairs } = scripted(draft, item("limpo"));
    await generateArtifact({ ...request(provider), filters: [noSecret] });
    expect(repairs()).toHaveLength(2);
  });
});

describe("perfil do app", () => {
  const twoMessages = generateFrom((header, generation) => {
    const { artifact } = generation;
    const messages = [{ role: "user" as const, content: `MEU PERFIL\n${header}` }];
    return askModel(generation, messages, artifact.schema, { name: artifact.name });
  });

  it("reaproveita o reparo, o check, os filtros e a contagem de tokens", async () => {
    const { provider, repairs } = scripted({ total: 9, itens: [item("a")] }, 1);
    const { value } = await generateArtifact({
      ...request(provider),
      profile: twoMessages,
      check: ({ total }) => (total === 1 ? [] : [{ path: ["total"], message: "errado" }]),
    });

    expect(value.total).toBe(1);
    expect(systemOf(provider.calls[0]!)).toBe("MEU PERFIL\nListe: C");
    expect(repairs()).toHaveLength(1);
  });

  it("generateArtifact aceita o perfil compact", async () => {
    const provider = new MockProvider();
    await generateArtifact({ ...request(provider), profile: "compact" });
    expect(provider.calls.map((call) => Object.keys(call.tool!.parameters!.properties as object))).toEqual([
      ["total"],
      ["itens"],
    ]);
  });
});
