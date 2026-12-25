import * as z from "zod";
import { EmptyResponseError, IncompleteResponseError, type OutputIssue } from "../../domain/errors.js";
import type { ChatMessage, FunctionDefinition, Usage } from "../../domain/generation/types.js";
import { describeIssues, parseJsonObject } from "../../json.js";
import type { Provider } from "./Provider.js";

export interface StructuredOptions {
  name?: string;
  description?: string;
  onChunk?: (accumulated: string) => void;
  onUsage?: (usage: Usage) => void;
  signal?: AbortSignal;
}

function describeProblem(issue: z.core.$ZodIssue): string {
  if (issue.code === "invalid_type" && /undefined/.test(issue.message)) return "ausente";
  if (issue.code === "too_small") return "vazio";
  return issue.message;
}

export function issuesOf(error: z.ZodError): OutputIssue[] {
  return error.issues.map((i) => ({
    path: i.path.filter((p): p is string | number => typeof p !== "symbol"),
    message: describeProblem(i),
  }));
}

export const invalidResponse = (issues: OutputIssue[], value: unknown, raw: string) =>
  Object.assign(new IncompleteResponseError(describeIssues(issues), raw), { issues, value });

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

export function structuredViaTool<T>(
  provider: Pick<Provider, "chatWithTool">,
  messages: ChatMessage[],
  model: string,
  schema: z.ZodType<T>,
  options: StructuredOptions = {},
): Promise<T> {
  return provider
    .chatWithTool(messages, model, toolFor(schema, options), options.onChunk, options.onUsage, options.signal)
    .then((raw) => parseStructured(schema, raw));
}

/**
 * Saída estruturada tipada em cima de qualquer provedor: usa `chatWithStructuredOutput` se existir;
 * senão `chatWithTool` + zod (provedores antigos continuam funcionando).
 */
export async function chatStructured<T>(
  provider: Provider,
  messages: ChatMessage[],
  model: string,
  schema: z.ZodType<T>,
  options: StructuredOptions = {},
): Promise<T> {
  options.signal?.throwIfAborted();
  if (provider.chatWithStructuredOutput) return provider.chatWithStructuredOutput(messages, model, schema, options);
  return structuredViaTool(provider, messages, model, schema, options);
}
