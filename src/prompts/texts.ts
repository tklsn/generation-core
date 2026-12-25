/** Os textos que o pacote envia ao modelo além dos prompts. O app pode trocar qualquer um, para outro idioma ou tom. */
export interface Texts {
  /** Entra nos prompts como `%{general_instructions}%`. */
  language(language: string): string;
  /** Vai no fim dos prompts do pacote. */
  detail: string;
  /** Mensagem do usuário que acompanha o prompt. */
  start: string;
  /** Devolve ao modelo uma resposta rejeitada. */
  rejected(reason: string): string;
  repairRole: string;
  /** Pede de novo só um trecho. `current` é o valor rejeitado, em JSON; ausente se o campo não veio. */
  repair(input: { prompt: string; path: string; problem: string; current?: string }): string;
  /** Perfil "compact": pede um campo. `filled` é o que já foi preenchido, em JSON. */
  field(input: { field: string; filled?: string }): string;
  /** Perfil "compact": acrescentado ao pedido quando a resposta passou do limite de tamanho. */
  shorter: string;
  /** Perfil "compact": pergunta o que falta em uma lista. `names` são os itens atuais, em JSON. */
  missing(input: { field: string; names: string }): string;
}

export const DEFAULT_TEXTS: Texts = {
  language: (language) => `Você deve retornar os resultados no seguinte idioma: ${language}`,
  detail:
    "Seja extremamente detalhado e completo em todos os campos. " +
    "Preencha cada campo com profundidade máxima, use exemplos concretos, " +
    "evite respostas genéricas ou ilustrativas. " +
    "Quanto mais informação relevante e específica, melhor. " +
    "Não devolva objeto parcial, campos vazios, listas vazias ou apenas o título da seção.",
  start: "Execute a tarefa descrita acima.",
  rejected: (reason) => `Sua resposta foi rejeitada: ${reason}. Refaça corrigindo isso.`,
  repairRole: "Você corrige um trecho de um JSON. Responda só com a ferramenta.",
  repair: ({ prompt, path, problem, current = "ausente" }) =>
    `${prompt}\n\nO trecho «${path}» veio com problema: ${problem}.\n` +
    `Valor atual: ${current}\nRefaça somente esse trecho.`,
  field: ({ field, filled }) =>
    `${filled ? `Já preenchido: ${filled}\n` : ""}Preencha somente o campo «${field}». ` +
    "Aproveite todas as decisões, regras, números e nomes que estão no material, inclusive os menos apoiados. " +
    "Não invente o que contradiz o material.",
  shorter: "Sua resposta anterior passou do limite de tamanho. Responda com menos itens e textos mais curtos.",
  missing: ({ field, names }) =>
    `Compare o material com a lista «${field}» abaixo. Liste somente itens novos, para o que está no material ` +
    `e ainda não aparece na lista. Se nada faltar, repita o último item.\n${names}`,
};

export function textsWith(custom: Partial<Texts> = {}): Texts {
  const informed = Object.fromEntries(Object.entries(custom).filter(([, text]) => text !== undefined));
  return { ...DEFAULT_TEXTS, ...informed };
}
