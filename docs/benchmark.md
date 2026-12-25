# Resultados por modelo

## Perfil `compact` campo a campo

Medições de 25/12/2026, com um projeto inventado (cooperativa de pesca). São poucas execuções: diferenças pequenas podem ser sorte.

### Quanto do material chega ao resultado

Briefing com 24 fatos verificáveis, em `ibm/granite-4-h-tiny` (LM Studio). Média de 3 execuções; o tempo soma o primeiro documento e os épicos. Aqui os épicos receberam o briefing e o primeiro documento; no pipeline, o padrão do `compact` é só o primeiro documento.

| Variante                              | 1º documento | Épicos   | Tempo |
| ------------------------------------- | ------------ | -------- | ----- |
| Campo a campo, sem ajuste             | 15,0         | 9,3      | 112 s |
| Com o pedido de aproveitar o material | 17,3         | 11,3     | 97 s  |
| Com a segunda pergunta                | 16,7         | 11,3     | 144 s |
| **Com os dois (atual)**               | 16,7         | **13,3** | 188 s |

No `gpt-6-luna` (OpenAI), uma execução de cada: todas as variantes ficaram com 24 no primeiro documento e 23 ou 24 nos épicos.

### Contra os outros perfis

Briefing com 12 fatos, `ibm/granite-4-h-tiny`, BDD e histórias só do primeiro épico, uma execução de cada. As linhas "sem ajustes" e "atual" são do mesmo perfil, antes e depois dos dois ajustes acima e do contexto só com o artefato anterior.

| Perfil                                       | Fatos no projeto | Épicos | Chamadas | Tempo                         |
| -------------------------------------------- | ---------------- | ------ | -------- | ----------------------------- |
| `compact` anterior (perguntas em texto puro) | 4                | 9      | 154      | parou em 7 min, sem histórias |
| `default`                                    | 9                | 1      | 8        | 150 s                         |
| `compact` campo a campo, sem ajustes         | 10               | 8      | 25       | 259 s                         |
| `compact` campo a campo, atual               | 11               | 12     | 26       | 470 s                         |

Com os dois ajustes, mas com todos os artefatos no contexto, o projeto parou nos épicos: o contexto de 8.192 tokens encheu.

No `gpt-6-luna`, com 4 épicos em série e sem ajustes, o `compact` levou 1.209 s e 693 mil tokens de entrada, contra 942 s e 165 mil do `default`, por 12 fatos contra 11. Para modelo remoto, use o `default`.

O `qwen/qwen3.5-9b` não concluiu o primeiro documento em nenhum dos dois perfis: 7 a 12 tokens por segundo nessa máquina e respostas cortadas em 2.048 tokens.

## `concurrency` com provedor real

`gpt-6-luna`, perfil `default`, 4 épicos, uma execução de cada, sem erros 429. A execução em série gerou cerca de 25% mais texto no total, o que explica parte da diferença.

| `concurrency` | Documentos e lista de épicos | BDD e histórias |
| ------------- | ---------------------------- | --------------- |
| 1             | 438 s                        | 504 s           |
| 4             | 391 s                        | 127 s           |

## Medições anteriores

> Os testes A, B e C são do perfil `compact` anterior, de perguntas em texto puro, removido do pacote. Ficam como histórico.

Mesma ideia em todas as execuções: "app de controle de gastos pessoais com metas mensais e relatórios". Uma execução por linha.

Só compare linhas do mesmo teste:

- **A:** `compact` anterior, sem máximo de itens, histórias e cenários de todos os épicos.
- **B:** `compact` anterior, sem máximo de itens, histórias e cenários **só do primeiro épico**, limite de 20 minutos. Modelos locais rodaram um por vez, com `reasoning_effort: "none"`; os da OpenAI, em paralelo, com o raciocínio padrão.
- **C:** `compact` anterior, com máximo de itens, rodadas em paralelo.
- **D:** perfil `default` (saída estruturada).

| Modelo                                          | Onde      | Teste | Resultado                      | Tempo   | Requisições | Custo (US$) | Funcionalidades | Épicos | Histórias | Cenários BDD | Texto (caracteres) |
| ----------------------------------------------- | --------- | ----- | ------------------------------ | ------- | ----------- | ----------- | --------------- | ------ | --------- | ------------ | ------------------ |
| `granite4:350m`                                 | Ollama    | A     | completo                       | ~3 min  | —           | local       | —               | 5      | 70        | 64           | 59 mil             |
| `gpt-5.4-mini`                                  | OpenAI    | A     | completo                       | ~17 min | —           | ~0,34       | 53              | 9      | 366       | 274          | 361 mil            |
| `gpt-5.4-nano`                                  | OpenAI    | A     | completo                       | ~21 min | 1057        | ~0,13       | 40              | 10     | 319       | 230          | 456 mil            |
| `gpt-4o-mini`                                   | OpenAI    | A     | completo                       | ~27 min | 1056        | ~0,06       | 49              | 9      | 319       | 230          | 389 mil            |
| `gpt-5-nano`                                    | OpenAI    | A     | completo                       | ~89 min | 1018        | ~0,34       | 47              | 7      | 301       | 243          | 758 mil            |
| `ibm/granite-4-h-tiny`                          | LM Studio | B     | completo                       | 6 min   | 199         | local       | 35              | 9      | 41        | 24           | 68 mil             |
| `google/gemma-4-e4b`                            | LM Studio | B     | completo                       | 20 min  | 176         | local       | 38              | 9      | 31        | 20           | 92 mil             |
| `qwen/qwen3.5-9b`                               | LM Studio | B     | completo                       | 20 min  | 122         | local       | 27              | 9      | 17        | 9            | 55 mil             |
| `deepseek-v4-pro-qwen3.5-9b-uncensored-heretic` | LM Studio | B     | parou antes das histórias      | 20 min  | 89          | local       | 27              | 9      | 0         | 9            | 44 mil             |
| `prism-ml/bonsai-27b`                           | LM Studio | B     | parou antes dos épicos         | 20 min  | 76          | local       | 29              | 0      | 0         | 0            | 34 mil             |
| `deepseek/deepseek-r1-0528-qwen3-8b`            | LM Studio | B     | nenhum documento concluído     | 20 min  | 11          | local       | 0               | 0      | 0         | 0            | —                  |
| `microsoft/phi-4-mini-reasoning`                | LM Studio | B     | nenhum documento concluído     | 20 min  | 26          | local       | 0               | 0      | 0         | 0            | —                  |
| `gpt-5.4-nano`                                  | OpenAI    | B     | completo                       | 192 s   | 170         | 0,02        | 34              | 8      | 29        | 24           | 74 mil             |
| `gpt-5.4-mini`                                  | OpenAI    | B     | completo                       | 237 s   | 232         | 0,07        | 60              | 9      | 41        | 30           | 78 mil             |
| `gpt-4o-mini`                                   | OpenAI    | B     | completo                       | 300 s   | 195         | 0,01        | 45              | 9      | 35        | 24           | 84 mil             |
| `gpt-5-nano`                                    | OpenAI    | B     | completo                       | 1173 s  | 246         | ~0,08       | 58              | 9      | 44        | 38           | 173 mil            |
| `gpt-5.4-mini`                                  | OpenAI    | C     | completo                       | 111 s   | —           | —           | 15              | 5      | 25        | 15           | 36 mil             |
| `gpt-5.4-nano`                                  | OpenAI    | C     | completo                       | 121 s   | —           | —           | 15              | 5      | 25        | 15           | 48 mil             |
| `gpt-4o-mini`                                   | OpenAI    | C     | completo                       | 176 s   | —           | —           | 15              | 5      | 25        | 15           | 53 mil             |
| `gpt-5-nano`                                    | OpenAI    | C     | completo                       | 473 s   | —           | —           | 15              | 5      | 25        | 15           | 69 mil             |
| `gpt-4o-mini`                                   | OpenAI    | D     | completo                       | 232 s   | —           | —           | —               | 8      | 50        | —            | 96 mil             |
| `gpt-5.4-mini`                                  | OpenAI    | D     | completo                       | 971 s   | —           | —           | —               | 12     | 215       | —            | 1,1 milhão         |
| `gpt-5.4-nano`                                  | OpenAI    | D     | completo                       | 1464 s  | —           | —           | —               | 13     | 179       | —            | 978 mil            |
| `gpt-5-nano`                                    | OpenAI    | D     | completo                       | 1729 s  | —           | —           | —               | 12     | 146       | —            | 344 mil            |
| `granite4:350m`                                 | Ollama    | D     | falhou (resposta em repetição) | 182 s   | —           | local       | —               | —      | —         | —            | —                  |

"—" significa não medido ou não gerado.

**Custo:** "local" não paga por token. Os valores da OpenAI usam os preços de tabela de dezembro de 2026, por 1 milhão de tokens (entrada / saída): `gpt-5-nano` 0,05 / 0,40; `gpt-4o-mini` 0,15 / 0,60; `gpt-5.4-nano` 0,20 / 1,25; `gpt-5.4-mini` 0,75 / 4,50. Os tokens foram medidos em uma nova execução do teste B (no `gpt-4o-mini`, 181 requisições; no `gpt-5-nano`, só as 87 primeiras). Valores com "~" são extrapolados para o número de requisições do teste (cerca de 1050 no A). O do `gpt-5-nano` é o menos preciso.
