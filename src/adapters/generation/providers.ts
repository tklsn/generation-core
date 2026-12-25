import type { Provider } from "../../ports/generation/Provider.js";
import { type OpenAICompatibleOptions, OpenAICompatibleProvider } from "./OpenAICompatibleProvider.js";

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
  /** Cabeçalhos somados aos do provedor (ex.: `HTTP-Referer` e `X-Title`, que identificam o app no OpenRouter). */
  defaultHeaders?: Record<string, string>;
  fetch?: typeof fetch;
  retryDelayMs?: number;
}

type Config = Pick<
  OpenAICompatibleOptions,
  "structuredMode" | "defaultHeaders" | "normalizeModel" | "sampling" | "chatSampling"
>;

// Medido com granite4:350m: temperature 0.2 + frequency_penalty 0.4 fizeram o modelo entrar em loop; o padrão do servidor funciona.
// `max_tokens` corta o modelo que não para de gerar (loop dentro do schema); vira ResponseTruncatedError e o pipeline retenta.
const LOCAL = {
  structuredMode: "json_schema" as const,
  sampling: { max_tokens: 2048 },
  // Texto livre (`chat`): com o padrão do servidor o granite desvia de idioma e de assunto.
  chatSampling: { temperature: 0.2, max_tokens: 2048 },
};

const CONFIG: Record<ProviderName, Config> = {
  openai: { structuredMode: "structured_outputs", normalizeModel: (m) => m.replace("openai/", "") },
  anthropic: { structuredMode: "tools", defaultHeaders: { "anthropic-version": "2023-06-01" } },
  openrouter: { structuredMode: "tools" },
  ollama: LOCAL,
  lmstudio: LOCAL,
};

export function createProvider({
  provider,
  apiKey,
  baseURL,
  defaultHeaders,
  fetch,
  retryDelayMs,
}: CreateProviderOptions): Provider {
  // Servidores locais ignoram a chave, mas o SDK exige uma.
  const local = CONFIG[provider] === LOCAL;
  return new OpenAICompatibleProvider({
    ...CONFIG[provider],
    baseURL: baseURL ?? PROVIDER_URLS[provider],
    apiKey: local ? provider : (apiKey ?? ""),
    defaultHeaders: { ...CONFIG[provider].defaultHeaders, ...defaultHeaders },
    fetch,
    retryDelayMs,
  });
}
