# Formato do projeto (`.deck.json`, v3)

O arquivo que D.E.C.K, SofIA, Foz e, depois, Castor usam para trocar um projeto. É um JSON só, com `schemaVersion: 3`, escrito por `exportProject(state, app)` e lido por `importProject(json)`. O schema é `ExportV3Schema`, em `src/export/schema.ts`; o apoio à decisão está em `src/domain/support.ts`.

## O que vai no arquivo

| Campo                                      | Conteúdo                                                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `source`                                   | App que gerou o arquivo (`deck`, `sofia`, `castor`, `foz`) e o id do projeto lá                                  |
| `project`                                  | Id, título, prompt, idioma e data de criação                                                                     |
| `generation`                               | Provedor, modelo, versão dos prompts e tokens gastos                                                             |
| `status`                                   | Estado do que ainda não tem conteúdo                                                                             |
| `artifacts[]`                              | Contexto aprimorado, requisitos, plano, escopo e arquitetura, como objetos tipados                               |
| `epics[]`                                  | Nome, descrição, funcionalidades, BDD, prioridades (`RICE`, `MOSCOW`, `WSJF`) e histórias                        |
| `epics[].userStories[]`                    | Título, descrição, critérios, subtarefas, `priority` (`must` a `wont`) e `progress` (`PENDING`, `DOING`, `DONE`) |
| `support.decisions[]`                      | Pergunta, opções, critérios, notas, escolha, justificativa, datas e a matriz como estava na decisão              |
| `support.assumptions[]`, `support.risks[]` | Premissas com seus vínculos; riscos com probabilidade e impacto de 1 a 3, `response` e `plan`                    |

Nunca vão: chaves de API, dados de quem usa o app, preços, margens e créditos.

## Regras

- **Tudo é `strict`.** Campo desconhecido é erro, não perda silenciosa. Campo novo no formato exige versão nova.
- **Leitura:** v1, v2 e v3. **Escrita:** só v3. Um app com o pacote anterior a 0.3.0 recusa o v3 e pede para atualizar.
- **Importar cria um projeto novo.** Os ids são trocados e o antigo fica em `originalId`; os vínculos de `support` seguem os ids novos. `preserveIds: true` mantém os do arquivo.
- **Vínculos são conferidos:** a opção escolhida, as notas e as premissas só podem apontar para itens que estão no arquivo.

## O que cada app não guarda

| App   | Perde ou muda ao importar                                                                                                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SofIA | Prioridade da história (`must` a `wont`). Resposta e plano do risco entram no texto do risco. Quem decidiu não vem: o histórico começa em quem importou                                          |
| Deck  | Guarda decisões, premissas, riscos e prioridades e os devolve ao exportar, mas ainda não os mostra em tela                                                                                       |
| Foz   | Não guarda projetos: converte o arquivo em Markdown, com as decisões em `decisoes.md`. Ao converter do Strateegia, grava `projeto.deck.json` em v1, para Decks antigos lerem; ao importar, em v3 |

O histórico de revisões e os autores não fazem parte do formato.

## Castor (ainda não implementado)

O formato já comporta o Castor. O mapa abaixo é o combinado para quando ele for ligado.

| Castor                                | Arquivo                                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Nome do projeto                       | `project.title`                                                                                             |
| Briefing                              | `project.prompt`; acima de 10 mil caracteres, vai para `expandedPrompt.overview`                            |
| Escopo: dentro, fora, premissas       | `projectScope`; restrições e dependências entram como premissas, com prefixo                                |
| Requisitos com prioridade             | `requirementDocument`; `must`, `should` e `could` viram alta, média e baixa; `wont` vai para fora do escopo |
| Funcionalidades                       | `epics[]`                                                                                                   |
| Histórias, critérios e prioridade     | `userStories[]`                                                                                             |
| Componentes e justificativa do design | `projectArchitecture`                                                                                       |
| Decisões de design                    | `support.decisions`, já decididas                                                                           |
| Perguntas em aberto                   | `support.decisions` com `state: "OPEN"`                                                                     |
| Riscos: baixo, médio, alto            | `support.risks` com 1, 2 e 3, mais `response` e `plan`                                                      |

- O cliente é escolhido ao importar: não vai no arquivo.
- **Nunca exportar:** custos, horas, margens, propostas, versões, dados do cliente e notas de reunião.
- O Castor não guarda descrição do épico, subtarefas nem BDD.
- Os documentos exigem listas com ao menos um item. Se faltar, omita o documento ou use "não informado".
