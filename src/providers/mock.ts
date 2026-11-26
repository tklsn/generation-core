import type { Provider } from "../provider.js";
import type { ChatMessage, FunctionDefinition } from "../types.js";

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

  async chat(messages: ChatMessage[], model: string, onChunk?: (a: string) => void): Promise<string> {
    const call: MockCall = { kind: "chat", messages, model };
    this.calls.push(call);
    const out = await this.handler(call);
    onChunk?.(out);
    return out;
  }

  async chatWithTool(
    messages: ChatMessage[],
    model: string,
    tool: FunctionDefinition,
    onChunk?: (a: string) => void,
  ): Promise<string> {
    const call: MockCall = { kind: "tool", messages, model, tool };
    this.calls.push(call);
    const out = await this.handler(call);
    onChunk?.(out);
    return out;
  }
}
