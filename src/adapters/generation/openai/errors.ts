import OpenAI from "openai";
import { ModelRefusalError, ResponseTruncatedError } from "../../../domain/errors.js";

// Apenas falhas transitórias. Timeout não é repetido (já são 10 min) e erro 4xx/500 de template também não.
export function isTransient(error: unknown): boolean {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return false;
  if (error instanceof OpenAI.APIConnectionError) return true;
  if (error instanceof OpenAI.APIError) {
    return error.status === 429 || (error.status ?? 0) >= 502;
  }
  return false;
}

export const statusOf = (error: unknown) => (error instanceof OpenAI.APIError ? error.status : undefined);
// Partes do pedido que dá para tirar quando o servidor reclama delas.
export const REMOVABLE = {
  stream_options: /stream_options|include_usage/,
  system: /system role|role.{0,20}system|system (message|prompt|instruction)|developer instruction/i,
  parallel_tool_calls: /parallel_tool_calls/,
};

/** O servidor recusou o formato do pedido (o OpenRouter usa 404 quando nenhum endpoint aceita o parâmetro). */
export function isRejectedRequest(error: unknown): boolean {
  const status = statusOf(error);
  if (status === 400 || status === 422) return true;
  return status === 404 && /tool|response_format|parameter/i.test((error as Error).message);
}

/** Em saída estruturada, recusa e corte por tokens são erros próprios (senão viram "JSON inválido"). */
export function assertComplete(finish: string | null | undefined, refusal: string | null | undefined) {
  if (refusal) throw new ModelRefusalError(refusal);
  if (finish === "length") throw new ResponseTruncatedError();
}
