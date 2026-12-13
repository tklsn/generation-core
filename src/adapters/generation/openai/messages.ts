import type { ChatMessage, FunctionDefinition } from "../../../domain/generation/types.js";

// Templates de chat (ex.: Qwen) exigem ao menos uma mensagem `user`.
export function ensureUserTurn(messages: ChatMessage[]): ChatMessage[] {
  if (messages.some((m) => m.role === "user")) return messages;
  return [...messages, { role: "user", content: "Execute a tarefa descrita acima." }];
}

// Modelos sem `system`: vira `user`, juntando mensagens vizinhas do mesmo papel.
export function withoutSystem(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    const role = m.role === "system" ? "user" : m.role;
    const last = out.at(-1);
    if (last?.role === role) last.content += `\n\n${m.content}`;
    else out.push({ role, content: m.content });
  }
  return out;
}

export function withSchemaInText(messages: ChatMessage[], tool: FunctionDefinition): ChatMessage[] {
  const ask =
    "Responda somente com um objeto JSON válido que siga este JSON Schema, sem texto antes ou depois:\n" +
    JSON.stringify(tool.parameters);
  const last = messages.at(-1)!;
  return [...messages.slice(0, -1), { ...last, content: `${last.content}\n\n${ask}` }];
}
