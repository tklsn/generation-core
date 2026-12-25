import { z } from "zod";
import { EmptyResponseError, IncompleteResponseError, type OutputIssue } from "../../domain/errors.js";
import type { ChatMessage, FunctionDefinition, Usage } from "../../domain/generation/types.js";
import { describeIssues, parseJsonObject } from "../../json.js";
import type { Provider } from "./Provider.js";

export interface StructuredOptions {
  /** Nome e descrição da tool/schema enviados ao modelo. */
  name?: string;
  description?: string;
  /** Texto parcial (streaming). */
  onChunk?: (accumulated: string) => void;
  /** Tokens de cada requisição. */
  onUsage?: (usage: Usage) => void;
}

const word = (issue: z.core.$ZodIssue) =>
  issue.code === "invalid_type" && /undefined/.test(issue.message)
    ? "ausente"
    : issue.code === "too_small"
      ? "vazio"
      : issue.message;

/** Issues do zod no formato do pacote (caminho legível e mensagem em português). */
export function issuesOf(error: z.ZodError): OutputIssue[] {
  return error.issues.map((i) => ({
    path: i.path.filter((p): p is string | number => typeof p !== "symbol"),
    message: word(i),
  }));
}

/** Erro de resposta com campos errados: leva quais são (`issues`) e o JSON lido (`value`), para refazer só eles. */
export const invalidResponse = (issues: OutputIssue[], value: unknown, raw: string) =>
  Object.assign(new IncompleteResponseError(describeIssues(issues), raw), { issues, value });

/** Tool (nome, descrição e JSON Schema) de um schema zod. */
export function toolFor(
  schema: z.ZodType,
  { name = "resposta", description }: StructuredOptions = {},
): FunctionDefinition {
  const { $schema: _, ...parameters } = z.toJSONSchema(schema) as Record<string, unknown>;
  return { name, ...(description ? { description } : {}), parameters };
}

/** JSON do modelo → objeto validado. Se inválido, o erro leva os campos errados (`issues`) e o JSON lido (`value`). */
export function parseStructured<T>(schema: z.ZodType<T>, raw: string): T {
  if (!raw?.trim()) throw new EmptyResponseError();
  const value = parseJsonObject(raw);
  if (!value) throw new IncompleteResponseError("JSON inválido", raw);
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw invalidResponse(issuesOf(parsed.error), value, raw);
}

/** Saída estruturada tipada só com `chatWithTool` + zod. */
export function structuredViaTool<T>(
  provider: Pick<Provider, "chatWithTool">,
  messages: ChatMessage[],
  model: string,
  schema: z.ZodType<T>,
  options: StructuredOptions = {},
): Promise<T> {
  return provider
    .chatWithTool(messages, model, toolFor(schema, options), options.onChunk, options.onUsage)
    .then((raw) => parseStructured(schema, raw));
}

/**
 * Saída estruturada tipada em cima de qualquer provedor: usa `chatWithStructuredOutput` se existir;
 * senão `chatWithTool` + zod (provedores antigos continuam funcionando).
 */
export function chatStructured<T>(
  provider: Provider,
  messages: ChatMessage[],
  model: string,
  schema: z.ZodType<T>,
  options: StructuredOptions = {},
): Promise<T> {
  if (provider.chatWithStructuredOutput) return provider.chatWithStructuredOutput(messages, model, schema, options);
  return structuredViaTool(provider, messages, model, schema, options);
}
