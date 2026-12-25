# Como cada fluxo e cada classe funcionam

Este guia acompanha o código em execução: por onde uma chamada entra, por quais classes passa e o que acontece quando algo dá errado. As decisões de projeto, os erros e onde mexer estão em [como-funciona.md](como-funciona.md); o uso, no [README](../README.md); como adicionar passos, em [como-expandir.md](como-expandir.md).

## 1. Visão geral

O app chama uma função pública. Ela cria a classe que faz o trabalho, e a classe existe só durante aquela chamada.

| O app chama                      | Quem trabalha              | O que devolve                          |
| -------------------------------- | -------------------------- | -------------------------------------- |
| `runPipeline`                    | `RunPipeline`              | O mesmo estado, preenchido             |
| `retryArtifact`                  | `RetryArtifact`            | O mesmo estado, com o artefato refeito |
| `generateArtifact`               | `GenerateArtifact`         | Um objeto validado e os tokens gastos  |
| `defaultWorkflow.add` e outros   | `Workflow`                 | Outra lista de passos                  |
| `createProvider`                 | `OpenAICompatibleProvider` | O provedor que fala com o modelo       |
| `exportProject`, `importProject` | Funções, sem classe        | O arquivo do projeto, ou o estado lido |

Os dois caminhos de geração usam as mesmas peças:

```mermaid
flowchart TD
    app[App] --> pipeline[RunPipeline]
    app --> refazer[RetryArtifact] --> pipeline
    app --> avulso[GenerateArtifact]
    pipeline --> tentativas[attemptUntilDone]
    avulso --> tentativas
    tentativas --> gerador["Gerador: rascunho"]
    gerador --> reparo["Repair: corrige o que veio errado"]
    gerador --> provedor[Provider]
    reparo --> provedor
    provedor --> modelo[(Modelo)]
```

## 2. Os fluxos

### 2.1 Gerar um projeto inteiro

`runPipeline(state, options)`

1. `RunPipeline.execute` confere o modelo de cada passo, `concurrency` e os prompts. Valor inválido ou prompt ausente lança erro aqui, antes de qualquer chamada.
2. `listSteps` liga os passos do `workflow` ao estado. O que está em `SUCCESS` é pulado, por isso a mesma função serve para começar e para retomar. Cada passo é tentado no máximo uma vez por execução (com as suas retentativas).
3. Os passos de projeto anteriores aos passos por épico (no padrão, os cinco documentos e a lista de épicos) rodam um por vez. Se um falhar, a execução para, porque os seguintes dependem dele.
4. Os passos dos épicos rodam até `concurrency` por vez, na ordem do `workflow`: no padrão, todos os cenários BDD e depois todas as histórias. A falha em um épico não para os outros.
5. Os passos de projeto colocados depois dos de épico rodam por último, se todos os de épico terminaram.
6. O estado volta para quem chamou. Passo que falhou fica em `FAILURE`, com o motivo em `state.errors`. A falha de um artefato não lança exceção; só erro de uso ou de `onChange` lança.

Com `N` épicos e nenhuma correção, o perfil `default` faz `6 + 2N` chamadas ao modelo.

**Vários épicos ao mesmo tempo.** Cada vaga pega o próximo passo livre. Um passo espera os do mesmo épico que cita em `uses` (no padrão, as histórias esperam o BDD), e a vaga fica ocupada enquanto espera. Se um que entraria no contexto falhar, o passo fica para a execução seguinte. No padrão com `contextMode: "previous"`, as histórias não usam o BDD.

### 2.2 Executar um passo

`RunPipeline.runStep`, com `attemptUntilDone` (`attempts.ts`)

```mermaid
flowchart TD
    inicio["START: status DOING, onChange"] --> gerar[Gera e valida]
    gerar -->|deu certo| salvar["Grava no estado: SUCCESS, onChange"]
    gerar -->|deu errado| erro["Anota em state.errors, onError"]
    erro -->|dá para repetir| espera["Espera retryDelayMs × tentativa"]
    espera --> inicio
    erro -->|erro definitivo ou fim das tentativas| falha["FAILURE, onChange"]
```

- São até três tentativas: a primeira e `maxRetries` (padrão 2).
- Erro HTTP 4xx (exceto 408 e 429) e timeout não são repetidos: repetir não mudaria o resultado.
- Se a resposta veio inválida (`IncompleteResponseError`), a tentativa seguinte leva ao modelo o começo dela e o motivo ("Sua resposta foi rejeitada: ... Refaça corrigindo isso"), em vez de repetir o pedido às cegas. Vale para o perfil `default`; o `compact` não usa essa resposta.
- `onChange` roda fora da tentativa: se salvar falhar, a geração não é refeita, a execução para e o erro chega a quem chamou. Erro em `onProgress` ou `onError` só vai para o console.

### 2.3 Gerar e corrigir um artefato

`generateFrom` (`generators/structured.ts`)

1. `buildPrompt` monta o texto: procura a chave no catálogo do app, depois no `prompt` do passo e por último nos prompts do pacote (v2). A instrução de idioma entra aqui.
2. O perfil cria o rascunho: `default` pede o artefato inteiro em uma chamada; `compact` pede um campo por vez (`DraftByField`). O pedido passa por `chatStructured`, que converte o schema zod em JSON Schema e usa `chatWithStructuredOutput` se o provedor tiver; senão, `chatWithTool` + zod (provedores antigos continuam funcionando).
3. `Repair` valida o rascunho (schema, lixo, `filters` e `check`) e pede de novo só os trechos ruins.
4. O objeto validado volta para o passo, que o grava no estado.

Um rascunho com campos errados não é descartado: ele segue para o `Repair`. Já uma resposta que não é JSON, vazia ou cortada encerra a tentativa. No `compact`, a resposta cortada é antes pedida de novo, mais curta; um campo cortado duas vezes seguidas faz o passo inteiro recomeçar.

### 2.4 Refazer um artefato

`retryArtifact(state, options, kind, epicId?)`

1. `RetryArtifact.execute` apaga o artefato. Um passo de projeto leva junto os passos de projeto seguintes; se `epics` estiver entre eles, todos os épicos. Um passo por épico apaga só a si mesmo, no épico `epicId` ou em todos.
2. `onChange` é chamado, já com o conteúdo apagado.
3. O fluxo 2.1 roda e preenche o que falta, inclusive outros passos que estavam pendentes ou com falha.

`options` pode levar outro `provider`, para trocar de modelo.

Refazer o BDD não refaz as histórias do mesmo épico. Se elas precisarem dos cenários novos, peça também `userStories`. Um `epicId` que não existe lança `EpicNotFoundError`, e um `kind` fora do `workflow`, `UnknownStepError`, sem mexer no estado. O mesmo vale para os [passos do app](como-expandir.md#refazer-um-passo).

### 2.5 Gerar um artefato avulso

`generateArtifact(request)`

Usa os fluxos 2.2 e 2.3 com um prompt e um schema do app, no perfil pedido (padrão: `default`). Há três diferenças em relação ao pipeline:

- não lê nem grava estado;
- se todas as tentativas falharem, **lança** o último erro;
- sem `onProgress`, a primeira resposta é pedida sem streaming.

### 2.6 Conversar com o modelo

`OpenAICompatibleProvider.chatWithTool`

Fala o protocolo Chat Completions. Cada pedido tem três recuperações, da mais externa para a mais interna:

| Método         | Quando age                                                             | O que faz                  |
| -------------- | ---------------------------------------------------------------------- | -------------------------- |
| `chatWithTool` | O servidor recusou o formato do pedido                                 | Tenta a próxima estratégia |
| `ask`          | O servidor recusou `system`, `parallel_tool_calls` ou `stream_options` | Repete sem essa parte      |
| `retryOnce`    | Falha de conexão, 429 ou 502 em diante                                 | Espera e repete uma vez    |

- **Estratégias.** Começa pelo modo do provedor e segue `schema` → `tool` (`tool_choice: "required"`) → `tool` com `"auto"` → só texto, com o JSON Schema escrito na mensagem. Em `tool`, o pacote pede sem chamadas em paralelo (`parallel_tool_calls: false`), porque o modelo dividia o objeto em duas chamadas. Conta como recusa: HTTP 400 ou 422, ou 404 que cite `tool`, `response_format` ou `parameter` (como no OpenRouter). Se todas falharem, sobe o primeiro erro.
- **Partes recusadas.** Cada uma é retirada uma vez por modelo.
- **Espera.** 2 s (`retryDelayMs` do provedor) ou o que o servidor pedir em `Retry-After`, se for mais e até 60 s. Em stream, depois que o primeiro texto chegou, não há repetição, porque o app já recebeu parte da resposta.
- **Streaming.** Com `onChunk`, o texto parcial é entregue acumulado. O timeout de 10 min cobre até a resposta começar (inclui a carga do modelo no LM Studio) e, depois, o intervalo entre um pedaço e outro. Timeout não é repetido.
- **Tokens.** São lidos de `usage.prompt_tokens` e `completion_tokens`. Em stream, o pacote pede `stream_options.include_usage`.
- **Limpeza.** Sai o raciocínio entre `<think>` e `</think>`, mesmo ainda aberto no stream, e o texto em volta do JSON. No modo estrito da OpenAI, o schema é ajustado (`schema.ts`) e os `null` dos campos opcionais são removidos.
- **Recusa e corte.** Em saída estruturada viram `ModelRefusalError` e `ResponseTruncatedError`, em vez de "JSON inválido".

### 2.7 Cancelar

`signal`, em `runPipeline`, `retryArtifact` e `generateArtifact`

1. O app cancela o `AbortSignal`. O provedor encerra a conexão com o modelo, mesmo no meio de um stream; esperas entre tentativas também acabam na hora.
2. Nenhuma chamada nova começa: `chatStructured` confere o cancelamento antes de cada uma. Um `Provider` próprio recebe o `signal` como último argumento (em `chatWithStructuredOutput`, em `options`); se o ignorar, o pedido em andamento termina, mas nenhum outro começa.
3. No pipeline, o passo interrompido volta a `PENDING`, sem erro, e o estado é devolvido. Rodar de novo continua dali.
4. Em `generateArtifact`, que não tem estado, o motivo do cancelamento é lançado.

### 2.8 Exportar e importar

`exportProject` copia os campos do estado um a um. `importProject` lê a versão do arquivo, converte o v1, valida, troca os ids e monta um estado novo, que pode ir direto para `runPipeline` para completar o que faltar. As regras estão em [formato-do-projeto.md](formato-do-projeto.md).

## 3. As classes

### `UseCase<I, O>`

`src/usecases/UseCase.ts`, interna. Classe abstrata que todo caso de uso herda, com o mesmo contrato dos outros projetos da TKLSN: as dependências entram no construtor e `execute(input)` faz o trabalho. Quem herda dela: `RunPipeline`, `RetryArtifact` e `GenerateArtifact`. As funções públicas só criam a classe e chamam `execute`.

`DraftByField` e `Repair` não herdam, porque são etapas internas de um caso de uso, e não algo que o app pede.

### `RunPipeline`

`src/usecases/generation/Pipeline.ts`, interna. Guarda só as opções; o estado do projeto é a entrada de `execute` e é alterado no lugar.

| Método         | O que faz                                                                      |
| -------------- | ------------------------------------------------------------------------------ |
| `execute`      | Escolhe os passos na ordem e decide quando parar                               |
| `runEpicSteps` | Distribui os passos de épico entre as vagas                                    |
| `runStep`      | Roda um passo: status, tentativas, erros e `onChange`                          |
| `generate`     | Escolhe gerador, modelo e provedor do passo, monta o contexto e soma os tokens |

Se `onChange` lançar durante os épicos, nenhuma vaga começa outro passo, e o erro só sai quando as que estavam rodando terminarem.

### `RetryArtifact`

`src/usecases/generation/Pipeline.ts`, interna. Recebe `{ state, kind, epicId }` em `execute`, apaga o artefato pedido e o que depende dele (`resetStep`, em `state.ts`) e entrega o estado a `RunPipeline`.

### `GenerateArtifact`

`src/usecases/generation/generateArtifact.ts`, interna. Recebe o pedido inteiro em `execute`.

| Método     | O que faz                                                                              |
| ---------- | -------------------------------------------------------------------------------------- |
| `execute`  | Confere modelo e prompt, tenta gerar, soma os tokens e devolve o valor ou lança o erro |
| `generate` | Traduz o pedido do app para o gerador                                                  |

### `Workflow`

`src/usecases/generation/workflow.ts`, pública. A lista imutável de passos. `defaultWorkflow` tem os do pacote, definidos em `DEFAULT_STEPS` (`domain/generation/steps.ts`).

| Método   | O que faz                                                       |
| -------- | --------------------------------------------------------------- |
| `add`    | Devolve outro `Workflow` com o passo novo na posição            |
| `change` | Devolve outro com o passo alterado, sem mudar `kind` ou `scope` |
| `remove` | Devolve outro sem o passo, que também sai do `uses` dos outros  |

O construtor valida a lista inteira e lança `WorkflowError`. Uso em [como-expandir.md](como-expandir.md).

### `generatorFor`

`src/usecases/generation/generators/profile.ts`, função interna. Traduz o `profile` no gerador: `default` é `generateStructured`, `compact` é `generateByField`, e uma função do app é usada como veio. Vale o `profile` do passo e, sem ele, o do pipeline.

### `extras`

Não é classe. [`state.extras` e `epic.extras`](como-expandir.md#um-exemplo-completo) guardam os resultados dos passos do app. Os passos do pacote continuam em `documents` e nos campos de cada épico. `listSteps` esconde a diferença: cada passo lê e grava no seu lugar.

### `DraftByField`

`src/usecases/generation/generators/compact.ts`, interna. Monta o rascunho do perfil `compact` e guarda o que já foi preenchido.

| Método       | O que faz                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `create`     | Percorre os campos de topo do schema, na ordem                                                  |
| `fill`       | Pede um campo, com um resumo do que já existe; se a resposta for cortada, pede outra mais curta |
| `addMissing` | Pergunta o que faltou na lista de funcionalidades ou de épicos e soma só os nomes novos         |
| `ask`        | Faz a chamada ao modelo para um campo                                                           |

Os campos são pedidos um por vez (`overview`, depois `features`, depois `flows`…), com o mesmo prompt do perfil `default`. Campo que vier ilegível fica ausente, e o `Repair` o pede de novo. A segunda pergunta é um extra: se a resposta vier ruim, fica a lista que já existe. [Por que o perfil é assim](como-funciona.md#perfil-compact-por-que-é-assim).

### `Repair`

`src/usecases/generation/validate.ts`, interna. Guarda o schema e o `check` do passo, os `filters`, o valor que está sendo corrigido e a função que pede um trecho ao modelo.

| Método            | O que faz                                                                |
| ----------------- | ------------------------------------------------------------------------ |
| `run`             | Valida, refaz os trechos ruins e repete, por até três rodadas            |
| `redoUnit`        | Refaz um trecho e só o grava se o novo for válido                        |
| `dropBrokenItems` | Depois da terceira rodada, tira da lista os itens que não se consertaram |
| `failure`         | Monta o erro com os campos ruins e o valor atual                         |

O trecho é o menor que dá para refazer: um item de lista (`features[2]`) ou um campo de topo (`overview`). Ele é pedido pela tool `corrigir_trecho`, com o valor atual e o motivo. O erro leva o caminho do campo (`features[0].scenarios[0].then`).

A validação usa o zod (forma e campos vazios), depois o `findJunk` (`junk.ts`) com os `filters` do app e, no artefato inteiro, o `check`. O `findJunk` detecta:

- texto copiado do molde do prompt (`<descrição>`, ou só "benefício");
- palavra repetida em loop ("etc etc etc etc");
- lista que só repete um texto. Se ela tem outros itens, as cópias (três ou mais) são descartadas sem perguntar ao modelo.

O único item de uma lista nunca é tirado. Se nada se aproveita, o erro sobe e o passo inteiro é tentado de novo.

### `OpenAICompatibleProvider`

`src/adapters/generation/OpenAICompatibleProvider.ts`, pública. Fala com qualquer serviço no formato Chat Completions. `createProvider` a cria já configurada para OpenAI, Anthropic, OpenRouter, Ollama ou LM Studio.

| Método                     | O que faz                                                     |
| -------------------------- | ------------------------------------------------------------- |
| `chat`                     | Texto livre                                                   |
| `chatWithTool`             | JSON em texto, no formato de uma tool                         |
| `chatWithStructuredOutput` | Objeto já validado por um schema zod                          |
| `structuredParams`         | Monta o pedido conforme a estratégia                          |
| `ask`                      | Envia e tira do pedido o que o servidor recusar               |
| `complete`                 | Escolhe entre stream e resposta única; detecta recusa e corte |
| `retryOnce`                | Repete uma vez as falhas passageiras                          |

A instância lembra, por modelo, a estratégia que funcionou e as partes recusadas. Reutilize a mesma instância para não repetir pedidos que o servidor já recusou.

### `MockProvider`

`src/adapters/generation/MockProvider.ts`, pública. Provedor para testes, sem rede. Responde com um exemplo válido para o schema ou com o que o seu `handler` devolver, e guarda cada pedido em `calls`. Não informa tokens.

### Classes de erro

Estão na [tabela de erros](como-funciona.md#erros).

## 4. Onde começar a procurar

| Sintoma                                  | Comece por                                                     |
| ---------------------------------------- | -------------------------------------------------------------- |
| Um passo ficou em `FAILURE`              | `state.errors` e o `onError`, que mostra cada tentativa        |
| O modelo devolve conteúdo ruim           | `src/junk.ts`, `src/domain/generation/schemas.ts` e o prompt   |
| O servidor recusa o pedido               | `STRATEGIES` no provedor e `REMOVABLE` em `openai/errors.ts`   |
| Um artefato não recebeu certa informação | `uses` e `usesPrevious` do passo (`workflow.steps`)            |
| A geração está lenta                     | `concurrency`; depois, no `onError`, as tentativas repetidas   |
| Um arquivo não importa                   | A mensagem do erro, que cita o campo, e `src/export/schema.ts` |
