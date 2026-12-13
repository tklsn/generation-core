import type { z } from "zod";
import type { Provider } from "../../ports/generation/Provider.js";
import { parseStructured, type StructuredOptions, toolFor } from "../../ports/generation/structured.js";
import type { ChatMessage, FunctionDefinition } from "../../domain/generation/types.js";

export interface MockCall {
  kind: "chat" | "tool";
  messages: ChatMessage[];
  model: string;
  tool?: FunctionDefinition;
}

type Schema = Record<string, unknown> | undefined;

/** Gera um valor mínimo que satisfaz um JSON Schema simples (usado como resposta padrão do mock). */
export function exampleFromSchema(schema: Schema, name = "campo"): unknown {
  if (!schema) return `exemplo de ${name}`;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  switch (schema.type) {
    case "string":
      return `texto de exemplo para ${name}`;
    case "number":
    case "integer":
      return 1;
    case "boolean":
      return true;
    case "array": {
      const min = typeof schema.minItems === "number" ? schema.minItems : 1;
      return Array.from({ length: Math.max(1, min) }, (_, i) =>
        exampleFromSchema(schema.items as Schema, `${name} ${i + 1}`),
      );
    }
    case "object": {
      const props = (schema.properties ?? {}) as Record<string, Schema>;
      return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, exampleFromSchema(v, k)]));
    }
    default:
      return `exemplo de ${name}`;
  }
}

export type MockHandler = (call: MockCall) => string | Promise<string>;

/**
 * Provedor simulado: sem rede. Por padrão responde com um JSON válido para o schema
 * da tool. Passe `handler` para controlar a resposta ou lançar erros. Guarda as chamadas em `calls`.
 */
export class MockProvider implements Provider {
  readonly calls: MockCall[] = [];

  constructor(
    private readonly handler: MockHandler = (call) =>
      call.tool ? JSON.stringify(exampleFromSchema(call.tool.parameters)) : "resposta simulada",
    readonly id = "mock",
  ) {}

  chat(messages: ChatMessage[], model: string, onChunk?: (a: string) => void): Promise<string> {
    return this.respond({ kind: "chat", messages, model }, onChunk);
  }

  chatWithStructuredOutput<T>(
    messages: ChatMessage[],
    model: string,
    schema: z.ZodType<T>,
    options: StructuredOptions = {},
  ): Promise<T> {
    return this.chatWithTool(messages, model, toolFor(schema, options), options.onChunk).then((raw) =>
      parseStructured(schema, raw),
    );
  }

  chatWithTool(
    messages: ChatMessage[],
    model: string,
    tool: FunctionDefinition,
    onChunk?: (a: string) => void,
  ): Promise<string> {
    return this.respond({ kind: "tool", messages, model, tool }, onChunk);
  }

  private async respond(call: MockCall, onChunk?: (a: string) => void): Promise<string> {
    this.calls.push(call);
    const out = await this.handler(call);
    onChunk?.(out);
    return out;
  }
}
