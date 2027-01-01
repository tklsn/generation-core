# Formato do projeto (JSON, v3 e v4)

O arquivo que guarda um projeto ou o leva de um app para outro. É um JSON só, escrito por `exportProject(state, app?)` e lido por `importProject(json)`. Sai com `schemaVersion: 3`, ou 4 quando o app acrescentou algo (ver [v4](#v4-projetos-com-passos-do-app)). Os schemas são `ExportV3Schema` e `ExportV4Schema`, em `src/export/schema.ts`; o apoio à decisão está em `src/domain/support.ts`.

## O que vai no arquivo

| Campo                                      | Conteúdo                                                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `source`                                   | App que gerou o arquivo e o id do projeto lá; só existe se `app` for informado (ver [`source`](#source))         |
| `project`                                  | Id, título, prompt, idioma e data de criação                                                                     |
| `generation`                               | Provedor, modelo, versão dos prompts e tokens gastos                                                             |
| `status`                                   | Estado do que ainda não tem conteúdo                                                                             |
| `artifacts[]`                              | Contexto aprimorado, requisitos, plano, escopo e arquitetura, como objetos tipados                               |
| `epics[]`                                  | Nome, descrição, funcionalidades, BDD, prioridades (`RICE`, `MOSCOW`, `WSJF`) e histórias                        |
| `epics[].userStories[]`                    | Título, descrição, critérios, subtarefas, `priority` (`must` a `wont`) e `progress` (`PENDING`, `DOING`, `DONE`) |
| `support.decisions[]`                      | Pergunta, opções, critérios, notas, escolha, justificativa, datas e a matriz como estava na decisão              |
| `support.assumptions[]`, `support.risks[]` | Premissas com seus vínculos; riscos com probabilidade e impacto de 1 a 3, `response` e `plan`                    |

`support` é preenchido pelo app: o pipeline não o gera nem o lê, só o leva junto com o projeto.

**O que nunca é exportado:** chaves de API, os erros da geração (`state.errors`), o `extraContext` e os `originalId`. O formato também não tem campo para dados de quem usa o app, preços, autores nem histórico de revisões. O texto escrito pelo usuário e os [dados do app](#v4-projetos-com-passos-do-app) vão como estão.

### `source`

`source.app` aceita só quatro valores, em `PROJECT_APPS`: `deck`, `sofia`, `castor` e `foz`. São identificadores reservados a apps da TKLSN. Outro valor é recusado na importação. Se o seu app não é um deles, chame `exportProject(state)` sem o segundo argumento: o arquivo sai sem `source` e é importado do mesmo jeito.

## Regras

- **O formato é `strict`.** Campo desconhecido é erro, não perda silenciosa. Campo novo no formato exige versão nova. A exceção é o que é do app, no v4.
- **Leitura:** v1 a v4. **Escrita:** v3 ou v4. Um app com o pacote anterior a 0.3.0 recusa o v3 e pede para atualizar.
- **Versões antigas:** a v1 (0.1.x) guardava documentos e BDD como a string JSON do modelo; o import converte e, se um documento não bater com o formato, o erro aponta o campo. A v2 tinha só documentos e BDD como objetos tipados. `ExportV1Schema` e `ExportV2Schema` servem só para ler. `parseDocument` e `parseDocuments` leem documentos guardados como string, úteis para migrar dados salvos.
- **Erros:** versão desconhecida lança `UnsupportedSchemaVersionError`; arquivo inválido ou com campo extra, `InvalidExportError` com o caminho do campo.
- **Os campos são copiados um a um** do estado (nunca `...state`), então uma chave de API guardada nele por engano não vai para o arquivo.
- **Importar cria um projeto novo.** Os ids são trocados e o antigo fica em `originalId`; os vínculos de `support` seguem os ids novos. `preserveIds: true` mantém os do arquivo.
- **Listas dos documentos não podem ser vazias.** Um documento que não tem o que pôr numa lista obrigatória deve ficar fora do arquivo.
- **Vínculos são conferidos:** a opção escolhida, as notas e as premissas só podem apontar para itens que estão no arquivo.

## v4: projetos com passos do app

`exportProject` só escreve v4 se o projeto ou um épico tiver `extras`, ou se um documento ou BDD tiver campo além do schema do pacote, em qualquer profundidade. Sem nada disso, o arquivo é o v3 de sempre.

| O que o v4 acrescenta | Conteúdo                                                                       |
| --------------------- | ------------------------------------------------------------------------------ |
| `project.extras`      | Resultado dos passos do projeto, pelo `kind`: `{ status, content? }`           |
| `epics[].extras`      | O mesmo, para os passos por épico                                              |
| Documentos e BDD      | Campos que o app acrescentou ao schema de um passo, mantidos na ida e na volta |

- Cada componente da arquitetura aceita um `id` do app (`IdentifiedProjectArchitectureSchema`). Com ele o arquivo sai v4 e o id é mantido na ida e na volta, mesmo sem `preserveIds`; sem ele, continua v3. O id não vai ao modelo nem ao Markdown.
- `content` é qualquer JSON e não é alterado, nem quando os ids são trocados.
- O conteúdo dos extras e os campos a mais vão para o arquivo como estão: o app não pode guardar segredos neles.
- **Um app com um pacote sem suporte ao v4 recusa o arquivo** e pede para atualizar.
- **Cada app precisa [salvar `extras`](como-expandir.md#salvar-exportar-e-importar) no próprio banco.**
- Sem opções, `importProject` devolve os extras como vieram. Com `importProject(json, { workflow })`, o `schema` de cada passo confere os extras que o workflow conhece, os documentos e o BDD; o que não bate é `InvalidExportError`. O `check` não roda. Isso vale também para v1 a v3: se o app tornou um campo obrigatório, um arquivo sem ele é recusado.
