import type OpenAI from "openai";
import type { Usage } from "../../../domain/generation/types.js";
import { visibleText } from "./thinking.js";

/** Resposta do modelo, igual com ou sem stream. */
export interface Reply {
  toolArguments: string;
  content: string;
  refusal?: string | null;
  finishReason?: string | null;
}

type OnUsage = ((usage: Usage) => void) | undefined;

function reportUsage(usage: OpenAI.CompletionUsage | null | undefined, onUsage: OnUsage) {
  if (usage) onUsage?.({ inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens });
}

export function readResponse(response: OpenAI.ChatCompletion, onUsage: OnUsage): Reply {
  reportUsage(response.usage, onUsage);
  const choice = response.choices[0];
  const call = choice?.message?.tool_calls?.[0];
  return {
    toolArguments: call?.type === "function" ? call.function.arguments : "",
    content: choice?.message?.content ?? "",
    refusal: choice?.message?.refusal,
    finishReason: choice?.finish_reason,
  };
}

/** Junta os pedaços do stream. `onText` recebe o texto acumulado a cada pedaço com texto. */
export async function readStream(
  stream: AsyncIterable<OpenAI.ChatCompletionChunk>,
  onText: (accumulated: string) => void,
  onUsage: OnUsage,
): Promise<Reply> {
  const reply = { toolArguments: "", content: "", refusal: "", finishReason: undefined as Reply["finishReason"] };
  let firstCall: number | undefined;

  for await (const chunk of stream) {
    reportUsage(chunk.usage, onUsage);
    const choice = chunk.choices[0];
    // Só a primeira tool call vale, como sem stream; juntar duas daria um JSON inválido.
    const toolCalls = choice?.delta?.tool_calls ?? [];
    firstCall ??= toolCalls[0]?.index;
    const argumentsPiece = toolCalls.find((call) => call.index === firstCall)?.function?.arguments ?? "";
    const contentPiece = choice?.delta?.content ?? "";

    reply.finishReason = choice?.finish_reason ?? reply.finishReason;
    reply.refusal += choice?.delta?.refusal ?? "";
    reply.toolArguments += argumentsPiece;
    reply.content += contentPiece;
    if (argumentsPiece || contentPiece) onText(visibleText(reply.toolArguments || reply.content));
  }
  return reply;
}
