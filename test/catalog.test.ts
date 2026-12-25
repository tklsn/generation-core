import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  MockProvider,
  PromptNotFoundError,
  createState,
  generateArtifact,
  getPrompt,
  listPromptKeys,
  runPipeline,
  v1Catalog,
  v2Catalog,
  type PromptCatalog,
  type Provider,
  type Usage,
} from "../src/index.js";
import { fastOpts, httpError, systemOf, toolName } from "./helpers.js";

const catalog = (entries: Record<string, { header: string; loop?: string[] }>): PromptCatalog => ({
  version: "app-1",
  get: (key) => entries[key],
});

describe("catálogo de prompts", () => {
  it.each([
    ["v1", v1Catalog],
    ["v2", v2Catalog],
  ])("o %s do pacote é um catálogo com as chaves do pipeline", (version, own) => {
    expect(own.version).toBe(version);
    for (const key of listPromptKeys()) expect(JSON.stringify(own.get(key)), key).toContain("%{context}%");
    expect(own.get("não existe")).toBeUndefined();
    expect(own.get("sofia:starter:expand-prompt", "en-US")).toBeUndefined();
  });

  it("usa o prompt do catálogo como está, só trocando os parâmetros", () => {
    const prompts = catalog({ "app:novo": { header: "Analise: %{context}%", loop: ["Idioma: %{lang}%"] } });
    expect(getPrompt("app:novo", { context: "X", lang: "pt-BR" }, "pt-BR", prompts)).toBe(
      "Analise: X\n\nIdioma: pt-BR",
    );
  });

  it("cai no prompt do pacote quando o catálogo não tem a chave", () => {
    const prompts = catalog({});
    const key = "sofia:starter:project-plan";
    expect(getPrompt(key, { context: "C" }, "pt-BR", prompts)).toBe(getPrompt(key, { context: "C" }));
  });

  it("no pipeline, o catálogo troca só os prompts que ele tem", async () => {
    const provider = new MockProvider();
    const prompts = catalog({ "sofia:starter:expand-prompt": { header: "MEU PROMPT: %{context}%" } });
    const state = createState({ title: "T", prompt: "IDEIA", provider: "mock", model: "m" });
    await runPipeline(state, { ...fastOpts(provider), prompts });

    const expand = provider.calls.find((c) => toolName(c) === "expand_project_description")!;
    expect(systemOf(expand)).toBe("MEU PROMPT: IDEIA");
    const plan = provider.calls.find((c) => toolName(c) === "generate_project_plan_section")!;
    expect(systemOf(plan)).toContain("Seja extremamente detalhado");
    expect(state.status.projectArchitecture).toBe("SUCCESS");
  });
});

describe("generateArtifact", () => {
  const Schema = z.object({ assumptions: z.array(z.object({ text: z.string().min(1) })).min(1) });
  const prompts = catalog({
    "app:decision:extract": { header: "Extraia premissas de: %{context}%\n%{general_instructions}% %{extra}%" },
  });
  const base = { model: "m", promptRef: "app:decision:extract", schema: Schema, prompts, retryDelayMs: 0 };

  it("gera um artefato com o prompt e o schema do app", async () => {
    const provider = new MockProvider();
    const { value } = await generateArtifact({
      ...base,
      provider,
      context: "DOCS",
      language: "en",
      params: { extra: "EXTRA" },
    });

    expect(Schema.parse(value)).toEqual(value);
    expect(provider.calls).toHaveLength(1);
    expect(toolName(provider.calls[0]!)).toBe("extract");
    expect(systemOf(provider.calls[0]!)).toBe(
      "Extraia premissas de: DOCS\nVocê deve retornar os resultados no seguinte idioma: en EXTRA",
    );
  });

  it("os parâmetros do app não substituem o contexto", async () => {
    const provider = new MockProvider();
    await generateArtifact({ ...base, provider, context: "DOCS", params: { context: "OUTRO" } });
    expect(systemOf(provider.calls[0]!)).toContain("Extraia premissas de: DOCS");
  });

  it("refaz só o item com problema, sem refazer o artefato", async () => {
    let first = true;
    const provider = new MockProvider((call) => {
      if (call.tool?.name === "corrigir_trecho") return JSON.stringify({ value: { text: "consertada" } });
      if (!first) throw new Error("não devia refazer o artefato");
      first = false;
      return JSON.stringify({ assumptions: [{ text: "boa" }, { text: "" }] });
    });
    const { value } = await generateArtifact({ ...base, provider, context: "C" });
    expect(value.assumptions.map((a) => a.text)).toEqual(["boa", "consertada"]);
  });

  it("tenta de novo um erro passageiro e soma os tokens", async () => {
    let calls = 0;
    // Provedor só com `chatWithTool`, que informa os tokens.
    const provider: Provider = {
      chat: async () => "",
      chatWithTool: async (_messages, _model, _tool, _onChunk, onUsage) => {
        if (++calls === 1) throw httpError(429, "limite");
        onUsage?.({ inputTokens: 10, outputTokens: 5 });
        return JSON.stringify({ assumptions: [{ text: "ok" }] });
      },
    };
    const errors: number[] = [];
    const seen: Usage[] = [];
    const result = await generateArtifact({
      ...base,
      provider,
      context: "C",
      onError: (e) => errors.push(e.attempt),
      onUsage: (u) => seen.push(u),
    });
    expect(result.value.assumptions[0]!.text).toBe("ok");
    expect(calls).toBe(2);
    expect(errors).toEqual([1]);
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(seen).toHaveLength(1);
  });

  it("onProgress que lança não derruba a geração nem gasta outra chamada", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const chatWithTool = vi.fn<Provider["chatWithTool"]>(async (_messages, _model, _tool, onChunk) => {
      onChunk?.("parcial");
      return JSON.stringify({ assumptions: [{ text: "ok" }] });
    });
    const provider = { chat: async () => "", chatWithTool };
    const onProgress = () => {
      throw new Error("tela fechada");
    };
    const { value } = await generateArtifact({ ...base, provider, context: "C", onProgress });
    expect(value.assumptions[0]!.text).toBe("ok");
    expect(chatWithTool).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it("sem onProgress, não pede streaming ao provedor", async () => {
    const chatWithTool = vi.fn<Provider["chatWithTool"]>(async () => JSON.stringify({ assumptions: [{ text: "ok" }] }));
    await generateArtifact({ ...base, provider: { chat: async () => "", chatWithTool }, context: "C" });
    expect(chatWithTool.mock.calls[0]![3]).toBeUndefined();
  });

  it("não tenta de novo um erro de pedido (4xx) e o devolve", async () => {
    const provider = new MockProvider(() => {
      throw httpError(400, "pedido inválido");
    });
    await expect(generateArtifact({ ...base, provider, context: "C" })).rejects.toThrow("pedido inválido");
    expect(provider.calls).toHaveLength(1);
  });

  it("prompt que não existe falha logo, sem chamar o modelo", async () => {
    const provider = new MockProvider();
    await expect(generateArtifact({ ...base, provider, promptRef: "app:nada", context: "C" })).rejects.toThrow(
      PromptNotFoundError,
    );
    expect(provider.calls).toHaveLength(0);
  });

  it("aceita os prompts v1 do pacote sem catálogo", async () => {
    const provider = new MockProvider();
    const { value } = await generateArtifact({
      provider,
      model: "m",
      promptRef: "sofia:starter:expand-prompt",
      schema: z.object({ overview: z.string() }).passthrough(),
      context: "IDEIA",
      retryDelayMs: 0,
    });
    expect(value).toBeTruthy();
    expect(systemOf(provider.calls[0]!)).toContain("IDEIA");
  });
});
