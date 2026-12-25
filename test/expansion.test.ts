import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  artifactToMarkdown,
  askModel,
  DEFAULT_TEXTS,
  type Generation,
  generateArtifact,
  generateFrom,
  getPrompt,
  type MockCall,
  MockProvider,
  type OutputIssue,
  type PromptCatalog,
  PromptLocaleNotAvailableError,
  PromptNotFoundError,
  ResponseTruncatedError,
  type TextFilter,
  type Texts,
} from "../src/index.js";
import { requirePrompt } from "../src/prompts/index.js";
import { generateByField } from "../src/usecases/generation/generators/compact.js";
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

const english: Texts = {
  language: (language) => `Answer in ${language}.`,
  detail: "Be thorough.",
  start: "Go.",
  rejected: (reason) => `Rejected: ${reason}`,
  repairRole: "You fix JSON.",
  repair: ({ prompt, path, current = "absent" }) => `${prompt}\nFix ${path}. Current: ${current}`,
  field: ({ field, filled = "nothing" }) => `Fill ${field}. Filled: ${filled}`,
  shorter: "Be shorter.",
  missing: ({ field, names }) => `Missing in ${field}? ${names}`,
};

const englishPrompts: PromptCatalog = {
  get: (_key, locale) => (locale === "en-US" ? { header: "List: %{context}% %{general_instructions}%" } : undefined),
};

/** Falha se alguma mensagem levar um texto padrão do pacote. O motivo do erro continua em português. */
function expectOnlyEnglish(provider: MockProvider) {
  const sent = provider.calls.flatMap((call) => call.messages.map((message) => message.content)).join("\n");
  const portuguese =
    /Você|Sua resposta|Seja |Execute a|Preencha|Aproveite|Compare o|Já preenchido|O trecho|Valor atual|ausente/;
  expect(sent.replace(/Rejected: .*/g, "")).not.toMatch(portuguese);
}

describe("textos e idioma", () => {
  const options = { texts: english, locale: "en-US", language: "en", prompts: englishPrompts } as const;

  it("no perfil default, todo texto enviado vem de `texts`", async () => {
    let drafts = 0;
    const provider = new MockProvider((call) => {
      // A primeira tentativa não se conserta; a segunda recebe a correção e acerta.
      if (toolName(call) === "corrigir_trecho") return "não é JSON";
      return JSON.stringify({ total: 1, itens: [item(drafts++ === 0 ? "" : "a")] });
    });
    await generateArtifact({ ...request(provider), ...options });

    const [draft, repair] = provider.calls;
    expect(systemOf(draft!)).toBe("List: C Answer in en.");
    expect(lastMessage(draft!)).toBe("Go.");
    expect(systemOf(repair!)).toBe("You fix JSON.");
    expect(lastMessage(repair!)).toBe('List: C Answer in en.\nFix itens[0]. Current: {"nome":"","notas":[]}');
    expect(lastMessage(provider.calls.at(-1)!)).toContain("Rejected: ");
    expectOnlyEnglish(provider);
  });

  it("no perfil compact, também os pedidos por campo, o mais curto e o do que falta", async () => {
    let cut = false;
    const provider = new MockProvider((call) => {
      if (toolName(call) === "corrigir_trecho") return JSON.stringify({ value: 1 });
      const asksEpics = "epics" in (call.tool!.parameters!.properties as object);
      if (asksEpics) return JSON.stringify({ epics: [{ name: "a" }] });
      if (cut) return "{}";
      cut = true;
      throw new ResponseTruncatedError();
    });
    await generateByField({
      ...options,
      artifact: {
        promptRef: "sofia:starter:epic-map",
        name: "lista",
        description: "",
        schema: z.object({ total: z.number(), epics: z.array(z.object({ name: z.string() })) }),
        keyList: "epics",
      },
      context: "C",
      model: "m",
      provider,
      onUsage: () => {},
    });

    const sent = provider.calls.map(lastMessage);
    expect(sent[0]).toBe("Fill total. Filled: nothing");
    expect(sent[1]).toBe("Fill total. Filled: nothing\nBe shorter.");
    expect(sent[2]).toBe("Fill epics. Filled: nothing");
    expect(sent[3]).toBe('Missing in epics? ["a"]');
    expect(sent[4]).toContain("Fix total. Current: absent");
    expectOnlyEnglish(provider);
  });

  it("o que `texts` não troca continua o do pacote", async () => {
    const provider = new MockProvider();
    await generateArtifact({ ...request(provider), texts: { start: "Vai." } });
    expect(lastMessage(provider.calls[0]!)).toBe("Vai.");
    expect(DEFAULT_TEXTS.start).toBe("Execute a tarefa descrita acima.");
  });
});

describe("ordem de resolução do prompt", () => {
  const key = "sofia:starter:epic-map";
  const stepPrompt = { header: "DO PASSO: %{context}%" };
  const appCatalog: PromptCatalog = { get: () => ({ header: "DO APP: %{context}%" }) };

  async function sentPrompt(extra: Partial<Generation>, prompt?: { header: string }) {
    const provider = new MockProvider();
    const generate = generateFrom((header, generation) =>
      askModel(generation, [{ role: "system", content: header }], generation.artifact.schema, {}),
    );
    await generate({
      artifact: { promptRef: key, prompt, name: "lista", description: "", schema: ListSchema },
      context: "C",
      language: "pt-BR",
      model: "m",
      provider,
      onUsage: () => {},
      ...extra,
    });
    return systemOf(provider.calls[0]!);
  }

  it("catálogo do app, depois o texto do passo, depois o do pacote", async () => {
    expect(await sentPrompt({ prompts: appCatalog }, stepPrompt)).toBe("DO APP: C");
    expect(await sentPrompt({}, stepPrompt)).toBe("DO PASSO: C");
    expect(await sentPrompt({})).toContain(DEFAULT_TEXTS.detail);
    expect(await sentPrompt({ texts: { detail: "DETALHE" } })).toMatch(/\n\nDETALHE$/);
  });

  it("o texto do passo vale em qualquer idioma; o pacote só tem pt-BR", async () => {
    expect(await sentPrompt({ locale: "en-US" }, stepPrompt)).toBe("DO PASSO: C");
    await expect(sentPrompt({ locale: "en-US" })).rejects.toThrow(PromptLocaleNotAvailableError);
    expect(() => getPrompt(key, {}, "en-US")).toThrow(PromptLocaleNotAvailableError);
  });

  it("requirePrompt confere antes de rodar", () => {
    expect(() => requirePrompt({ promptRef: "app:nada" })).toThrow(PromptNotFoundError);
    expect(() => requirePrompt({ promptRef: "app:nada", prompt: stepPrompt }, "en-US")).not.toThrow();
    expect(() => requirePrompt({ promptRef: "app:nada" }, "en-US", appCatalog)).not.toThrow();
  });

  it("generateArtifact falha sem chamar o modelo quando não há prompt no idioma", async () => {
    const provider = new MockProvider();
    const result = generateArtifact({ ...request(provider), locale: "es", prompts: englishPrompts });
    await expect(result).rejects.toThrow(PromptLocaleNotAvailableError);
    expect(provider.calls).toHaveLength(0);
  });
});

describe("rótulos do Markdown", () => {
  it("os do app somam-se aos do pacote e podem trocá-los", () => {
    const content = { personas: [{ name: "Ana", goals: ["g"] }], overview: "o", features: ["f"] };
    const md = artifactToMarkdown(content, { personas: "Personas", goals: "Objetivos", overview: "Overview" });
    expect(md).toContain("**Personas**");
    expect(md).toContain("_Objetivos_");
    expect(md).toContain("**Overview**");
    expect(md).toContain("**Funcionalidades**");
  });
});
