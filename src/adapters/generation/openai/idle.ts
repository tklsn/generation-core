import OpenAI from "openai";

type AbortableStream<T> = AsyncIterable<T> & { controller: AbortController };

/** Repassa os pedaços do stream; se passar `limitMs` sem chegar nenhum, corta a conexão e lança timeout. */
export async function* stopWhenIdle<T>(stream: AbortableStream<T>, limitMs: number): AsyncGenerator<T> {
  let idle = false;
  const stop = () => {
    idle = true;
    stream.controller.abort();
  };

  let timer = setTimeout(stop, limitMs);
  try {
    for await (const chunk of stream) {
      clearTimeout(timer);
      yield chunk;
      timer = setTimeout(stop, limitMs);
    }
  } catch (error) {
    if (!idle) throw error;
  } finally {
    clearTimeout(timer);
  }
  // O SDK encerra o stream abortado sem erro; sem isto, a resposta pela metade passaria por completa.
  if (idle) throw new OpenAI.APIConnectionTimeoutError({ message: "O modelo parou de responder no meio do stream." });
}
