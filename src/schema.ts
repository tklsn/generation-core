import type { FunctionDefinition } from "./domain/generation/types.js";

type Schema = Record<string, unknown>;

// Palavras-chave que o modo estrito dos structured outputs (OpenAI) não aceita.
const UNSUPPORTED = ["minItems", "maxItems", "minLength", "maxLength", "pattern", "format", "minimum", "maximum"];

function strictNode(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictNode);
  if (!node || typeof node !== "object") return node;

  const out: Schema = {};
  for (const [k, v] of Object.entries(node as Schema)) if (!UNSUPPORTED.includes(k)) out[k] = strictNode(v);

  if (out.type === "object" && out.properties && typeof out.properties === "object") {
    const props = out.properties as Record<string, Schema>;
    const required = new Set(Array.isArray(out.required) ? (out.required as string[]) : []);
    // O modo estrito exige todas as chaves em `required`; as opcionais viram "tipo ou null".
    for (const [key, prop] of Object.entries(props)) {
      if (!required.has(key) && typeof prop.type === "string") props[key] = { ...prop, type: [prop.type, "null"] };
    }
    out.required = Object.keys(props);
    out.additionalProperties = false;
  }
  return out;
}

/** Schema de uma tool no formato estrito de structured outputs: sem chaves extras e sem palavras-chave não suportadas. */
export function toStrictSchema(tool: FunctionDefinition): Schema {
  return strictNode(tool.parameters) as Schema;
}

/** Tira as chaves `null` que o modo estrito usa para campos opcionais (o resto do pacote espera "ausente"). */
export function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNulls);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Schema)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => [k, stripNulls(v)]),
    );
  }
  return value;
}
