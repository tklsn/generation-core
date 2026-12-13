/** Modelos de raciocínio devolvem o pensamento em <think>…</think> dentro do texto. */
export function stripThinking(text: string): string {
  // Alguns templates só devolvem o fechamento: o começo da resposta é raciocínio.
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/^[\s\S]*<\/think>/, "")
    .trim();
}

// Durante o stream, esconde também um <think> ainda aberto.
export function visibleText(text: string): string {
  const stripped = stripThinking(text);
  const open = stripped.indexOf("<think>");
  return (open >= 0 ? stripped.slice(0, open) : stripped).trim();
}
