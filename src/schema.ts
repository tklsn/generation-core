import type { FunctionDefinition } from "./domain/generation/types.js";

type Schema = Record<string, unknown>;

// Palavras-chave que o modo estrito dos structured outputs (OpenAI) não aceita.
const UNSUPPORTED = ["minItems", "maxItems", "minLength", "maxLength", "pattern", "format", "minimum", "maximum"];

// Aqui as chaves são nomes de campos, não palavras-chave: um campo pode se chamar "format".
const NAMED_SCHEMAS = ["properties", "$defs"];

const mapValues = (record: Schema, change: (value: unknown) => unknown): Schema =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value)]));

function strictNode(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictNode);
  if (!node || typeof node !== "object") return node;

  const out: Schema = {};
  for (const [k, v] of Object.entries(node as Schema)) {
    if (NAMED_SCHEMAS.includes(k)) out[k] = mapValues(v as Schema, strictNode);
    else if (!UNSUPPORTED.includes(k)) out[k] = strictNode(v);
  }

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

export function toStrictSchema(tool: FunctionDefinition): Schema {
  return strictNode(tool.parameters) as Schema;
}

/** O schema de objeto ou de lista; em "objeto ou null", o do objeto. */
function shapeOf(schema: Schema | undefined): Schema | undefined {
  const options = schema?.anyOf as Schema[] | undefined;
  return options?.find((option) => option.properties || option.items) ?? schema;
}

/**
 * Tira as chaves `null` que o modo estrito usa para campos opcionais (o resto do pacote espera "ausente").
 * Com o `schema` original, fica o `null` dos campos obrigatórios: ali ele é um valor.
 */
export function stripNulls(value: unknown, schema?: Schema): unknown {
  const shape = shapeOf(schema);
  if (Array.isArray(value)) return value.map((item) => stripNulls(item, shape?.items as Schema | undefined));
  if (value && typeof value === "object") {
    const required = (shape?.required ?? []) as string[];
    const properties = (shape?.properties ?? {}) as Record<string, Schema>;
    return Object.fromEntries(
      Object.entries(value as Schema)
        .filter(([key, child]) => child !== null || required.includes(key))
        .map(([key, child]) => [key, stripNulls(child, properties[key])]),
    );
  }
  return value;
}
