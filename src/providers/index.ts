import type { Provider } from "../provider.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";

export type ProviderName = "openai" | "anthropic" | "openrouter" | "ollama" | "lmstudio";

export const PROVIDER_URLS: Record<ProviderName, string> = {
  openai: "https://api.openai.com/v1/",
  anthropic: "https://api.anthropic.com/v1/", // endpoint compatível com OpenAI
  openrouter: "https://openrouter.ai/api/v1/",
  ollama: "http://localhost:11434/v1/",
  lmstudio: "http://localhost:1234/v1/",
};

export interface CreateProviderOptions {
  provider: ProviderName;
  /** Obrigatória para openai, anthropic e openrouter. Nunca é guardada pelo pacote. */
  apiKey?: string | null;
  /** Sobrescreve a URL padrão (ex.: Ollama/LM Studio em outra máquina). */
  baseURL?: string;
  fetch?: typeof fetch;
  retryDelayMs?: number;
}

/** Mesma configuração que o D.E.C.K usa hoje (`createLLMAdapter`). */
export function createProvider(opts: CreateProviderOptions): Provider {
  const { provider, apiKey, fetch, retryDelayMs } = opts;
  const baseURL = opts.baseURL ?? PROVIDER_URLS[provider];
  const common = { baseURL, fetch, retryDelayMs };

  switch (provider) {
    case "openai":
      return new OpenAICompatibleProvider({
        ...common,
        apiKey: apiKey ?? "",
        structuredMode: "structured_outputs",
        normalizeModel: (m) => m.replace("openai/", ""),
      });
    case "anthropic":
      return new OpenAICompatibleProvider({
        ...common,
        apiKey: apiKey ?? "",
        structuredMode: "tools",
        defaultHeaders: { "anthropic-version": "2023-06-01" },
      });
    case "openrouter":
      return new OpenAICompatibleProvider({
        ...common,
        apiKey: apiKey ?? "",
        structuredMode: "tools",
        defaultHeaders: { "HTTP-Referer": "https://github.com/tklsn/deck", "X-Title": "Deck" },
      });
    case "ollama":
    case "lmstudio":
      return new OpenAICompatibleProvider({
        ...common,
        apiKey: provider, // servidores locais ignoram a chave, mas o SDK exige uma
        structuredMode: "json_schema",
      });
  }
}

export { OpenAICompatibleProvider } from "./openai-compatible.js";
export type { OpenAICompatibleOptions, StructuredMode } from "./openai-compatible.js";
