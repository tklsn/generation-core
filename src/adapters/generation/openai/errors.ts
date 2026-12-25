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

// Limites por minuto cabem aqui; esperar mais que isso (cota diária) só atrasaria o erro.
const MAX_REQUESTED_WAIT_MS = 60_000;

/** Quanto o servidor pediu para esperar, em ms (`retry-after-ms`, ou `Retry-After` em segundos ou data). */
export function requestedWaitMs(error: unknown): number | undefined {
  const headers = error instanceof OpenAI.APIError ? (error.headers as Headers | undefined) : undefined;
  const inMs = headers?.get("retry-after-ms");
  const retryAfter = headers?.get("retry-after");
  if (!inMs && !retryAfter) return undefined;

  let wait = Number(inMs || Number(retryAfter) * 1000);
  if (Number.isNaN(wait)) wait = Date.parse(retryAfter!) - Date.now();
  return wait > 0 && wait <= MAX_REQUESTED_WAIT_MS ? wait : undefined;
}

// Partes do pedido que dá para tirar quando o servidor reclama delas.
export const REMOVABLE = {
  stream_options: /stream_options|include_usage/,
  system: /system role|role.{0,20}system|system (message|prompt|instruction)|developer instruction/i,
  parallel_tool_calls: /parallel_tool_calls/,
};
export type RemovablePart = keyof typeof REMOVABLE;

/** O servidor recusou o formato do pedido (o OpenRouter usa 404 quando nenhum endpoint aceita o parâmetro). */
export function isRejectedRequest(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError)) return false;
  if (error.status === 400 || error.status === 422) return true;
  return error.status === 404 && /tool|response_format|parameter/i.test(error.message);
}

/** Em saída estruturada, recusa e corte por tokens são erros próprios (senão viram "JSON inválido"). */
export function assertComplete(finish: string | null | undefined, refusal: string | null | undefined) {
  if (refusal) throw new ModelRefusalError(refusal);
  if (finish === "length") throw new ResponseTruncatedError();
}
