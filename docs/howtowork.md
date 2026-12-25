# Como cada fluxo e cada classe funcionam

Este guia acompanha o código em execução: por onde uma chamada entra, por quais classes passa e o que acontece quando algo dá errado. As decisões de projeto, os perfis e as formas de estender estão em [como-funciona.md](como-funciona.md); o uso, no [README](../README.md); como adicionar passos, em [como-expandir.md](como-expandir.md).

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
2. `listSteps` liga os passos do `workflow` ao estado. O que está em `SUCCESS` é pulado, por isso a mesma função serve para começar e para retomar.
3. Os passos de projeto anteriores aos passos por épico (no padrão, os cinco documentos e a lista de épicos) rodam um por vez. Se um falhar, a execução para.
4. Os passos dos épicos rodam até `concurrency` por vez, na ordem do `workflow`: no padrão, todos os cenários BDD e depois todas as histórias.
5. Os passos de projeto colocados depois dos de épico rodam por último, se todos os de épico terminaram.
6. O estado volta para quem chamou. Passo que falhou fica em `FAILURE`, com o motivo em `state.errors`.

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
- Erro HTTP 4xx (exceto 408 e 429) e timeout não são repetidos.
- Se a resposta veio inválida, a tentativa seguinte leva ao modelo o começo dela e o motivo da rejeição.
- Se `onChange` lançar, a execução para e o erro chega a quem chamou. Erro em `onProgress` ou `onError` só vai para o console.

### 2.3 Gerar e corrigir um artefato

`generateFrom` (`generators/structured.ts`)

1. `buildPrompt` monta o texto: procura a chave no catálogo do app, depois no `prompt` do passo e por último nos prompts do pacote (v2).
2. O perfil cria o rascunho: `default` pede o artefato inteiro em uma chamada; `compact` pede um campo por vez (`DraftByField`).
3. `Repair` valida o rascunho (schema, lixo, `filters` e `check`) e pede de novo só os trechos ruins.
4. O objeto validado volta para o passo, que o grava no estado.

Um rascunho com campos errados não é descartado: ele segue para o `Repair`. Já uma resposta que não é JSON, vazia ou cortada encerra a tentativa. No `compact`, a resposta cortada é antes pedida de novo, mais curta.

### 2.4 Refazer um artefato

`retryArtifact(state, options, kind, epicId?)`

1. `RetryArtifact.execute` apaga o artefato. Um passo de projeto leva junto os passos de projeto seguintes; se `epics` estiver entre eles, todos os épicos. Um passo por épico apaga só a si mesmo.
2. `onChange` é chamado, já com o conteúdo apagado.
3. O fluxo 2.1 roda e preenche o que falta, inclusive outros passos que estavam pendentes ou com falha.

Refazer o BDD não refaz as histórias do mesmo épico. Se elas precisarem dos cenários novos, peça também `userStories`. Um `epicId` que não existe lança `EpicNotFoundError`, e um `kind` fora do `workflow`, `UnknownStepError`, sem mexer no estado. O mesmo vale para os [passos do app](como-expandir.md#refazer-um-passo).

### 2.5 Gerar um artefato avulso

`generateArtifact(request)`

Usa os fluxos 2.2 e 2.3 com um prompt e um schema do app, no perfil pedido (padrão: `default`). Há três diferenças em relação ao pipeline:

- não lê nem grava estado;
- se todas as tentativas falharem, **lança** o último erro;
- sem `onProgress`, a primeira resposta é pedida sem streaming.

### 2.6 Conversar com o modelo

`OpenAICompatibleProvider.chatWithTool`

Cada pedido tem três recuperações, da mais externa para a mais interna:

| Método         | Quando age                                                             | O que faz                                                    |
| -------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| `chatWithTool` | O servidor recusou o formato do pedido                                 | Tenta a próxima estratégia: schema, tool, tool `auto`, texto |
| `ask`          | O servidor recusou `system`, `parallel_tool_calls` ou `stream_options` | Repete sem essa parte                                        |
| `retryOnce`    | Falha de conexão, 429 ou 502 em diante                                 | Espera e repete uma vez                                      |

A resposta então é limpa: sai o raciocínio (`<think>`), sai o texto em volta do JSON e, no modo estrito, saem os `null` dos campos opcionais.

Em 429, a espera é a que o servidor pedir, até 60 s; sem esse aviso, 2 s. Em stream, depois que o primeiro texto chegou, `retryOnce` não repete, porque o app já recebeu parte da resposta.

### 2.7 Cancelar

`signal`, em `runPipeline`, `retryArtifact` e `generateArtifact`

1. O app cancela o `AbortSignal`. O provedor encerra a conexão com o modelo, mesmo no meio de um stream; esperas entre tentativas também acabam na hora.
2. Nenhuma chamada nova começa: `chatStructured` confere o cancelamento antes de cada uma.
3. No pipeline, o passo interrompido volta a `PENDING`, sem erro, e o estado é devolvido. Rodar de novo continua dali.
4. Em `generateArtifact`, que não tem estado, o motivo do cancelamento é lançado.

### 2.8 Exportar e importar

- **`exportProject`** copia os campos do estado um a um. Sai v3, ou v4 se houver `extras` ou campos a mais em documentos e BDD. Uma chave de API guardada no estado por engano não vai para o arquivo, mas o conteúdo dos `extras` vai inteiro.
- **`importProject`** lê a versão do arquivo (v1 a v4), converte o v1 e valida tudo. Campo desconhecido é erro, exceto dentro do que é do app no v4. Depois troca os ids, guardando o antigo em `originalId`, e monta um estado novo. Com `preserveIds: true`, os ids ficam. Com `workflow`, confere o conteúdo com o schema de cada passo.

O estado importado pode ir direto para `runPipeline`, que completa o que faltar.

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

Não é classe. `state.extras` e `epic.extras` guardam, pelo `kind`, o `status` e o `content` dos passos do app. Os passos do pacote continuam em `documents` e nos campos de cada épico. `listSteps` esconde a diferença: cada passo lê e grava no seu lugar.

### `DraftByField`

`src/usecases/generation/generators/compact.ts`, interna. Monta o rascunho do perfil `compact` e guarda o que já foi preenchido.

| Método       | O que faz                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `create`     | Percorre os campos de topo do schema, na ordem                                                  |
| `fill`       | Pede um campo, com um resumo do que já existe; se a resposta for cortada, pede outra mais curta |
| `addMissing` | Pergunta o que faltou na lista de funcionalidades ou de épicos e soma só os nomes novos         |
| `ask`        | Faz a chamada ao modelo para um campo                                                           |

Campo que vier ilegível fica ausente, e o `Repair` o pede de novo.

### `Repair`

`src/usecases/generation/validate.ts`, interna. Guarda o schema e o `check` do passo, os `filters`, o valor que está sendo corrigido e a função que pede um trecho ao modelo.

| Método            | O que faz                                                                |
| ----------------- | ------------------------------------------------------------------------ |
| `run`             | Valida, refaz os trechos ruins e repete, por até três rodadas            |
| `redoUnit`        | Refaz um trecho e só o grava se o novo for válido                        |
| `dropBrokenItems` | Depois da terceira rodada, tira da lista os itens que não se consertaram |
| `failure`         | Monta o erro com os campos ruins e o valor atual                         |

O trecho é o menor que dá para refazer: um item de lista (`features[2]`) ou um campo de topo (`overview`). A validação usa o schema, o `findJunk` (texto copiado do prompt, palavras em loop, itens repetidos) com os `filters` do app e, no artefato inteiro, o `check`. O único item de uma lista nunca é tirado: nesse caso o passo falha e é tentado de novo.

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

| Classe                          | Significa                                      | Onde aparece                             |
| ------------------------------- | ---------------------------------------------- | ---------------------------------------- |
| `IncompleteResponseError`       | JSON inválido, ou campo ausente, vazio ou lixo | Geração; é repetida com o motivo         |
| `EmptyResponseError`            | O modelo não respondeu nada                    | Geração; é repetida                      |
| `ResponseTruncatedError`        | A resposta passou do limite de tokens          | Geração; é repetida                      |
| `ModelRefusalError`             | O modelo se recusou a responder                | Geração; é repetida                      |
| `MissingModelError`             | Faltou informar o modelo                       | Lançada antes de gerar                   |
| `EpicNotFoundError`             | O épico pedido não está no projeto             | Lançada por `retryArtifact`              |
| `UnknownStepError`              | O `kind` não está no `workflow`                | Lançada por `retryArtifact`              |
| `WorkflowError`                 | Lista de passos inválida                       | Lançada por `add`, `change` e `remove`   |
| `PromptNotFoundError`           | A chave do prompt não existe                   | Lançada antes de gerar e por `getPrompt` |
| `PromptLocaleNotAvailableError` | O prompt não existe naquele idioma             | Lançada antes de gerar e por `getPrompt` |
| `InvalidExportError`            | O arquivo não segue o formato                  | Lançada ao importar                      |
| `UnsupportedSchemaVersionError` | O arquivo é de uma versão desconhecida         | Lançada ao importar                      |

`IncompleteResponseError` traz `issues` (os campos ruins) e `value` (o que veio). É com eles que o `Repair` corrige só uma parte.

## 4. Onde começar a procurar

| Sintoma                                  | Comece por                                                     |
| ---------------------------------------- | -------------------------------------------------------------- |
| Um passo ficou em `FAILURE`              | `state.errors` e o `onError`, que mostra cada tentativa        |
| O modelo devolve conteúdo ruim           | `src/junk.ts`, `src/domain/generation/schemas.ts` e o prompt   |
| O servidor recusa o pedido               | `STRATEGIES` no provedor e `REMOVABLE` em `openai/errors.ts`   |
| Um artefato não recebeu certa informação | `uses` e `usesPrevious` do passo (`workflow.steps`)            |
| A geração está lenta                     | `concurrency`; depois, no `onError`, as tentativas repetidas   |
| Um arquivo não importa                   | A mensagem do erro, que cita o campo, e `src/export/schema.ts` |
