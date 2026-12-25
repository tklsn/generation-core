# Como o `@tklsn/generation-core` funciona

Este documento explica o pacote por dentro: o que ele faz, como o código está organizado, o que acontece em cada chamada e onde mexer para estender. O uso (instalação, exemplos, opções) está no [README](../README.md); as medições por modelo estão em [benchmark.md](benchmark.md); o passo a passo de cada fluxo e de cada classe, em [howtowork.md](howtowork.md); como um app adiciona passos, em [como-expandir.md](como-expandir.md).

## 1. O que o pacote faz

A partir de uma ideia em texto ("app de controle de gastos pessoais"), ele gera, chamando um modelo de linguagem, um projeto de software completo:

```
ideia
  └─ contexto ampliado → requisitos → plano → escopo → arquitetura      (5 documentos)
        └─ épicos
             └─ por épico: cenários BDD → histórias de usuário
```

O pacote **não** acessa banco, disco, rede (além do provedor de IA), Electron nem DOM. Ele recebe um provedor de IA e um objeto de estado, altera o estado no lugar e avisa cada mudança. Quem o usa (D.E.C.K, Sofia) decide onde salvar.

Três ideias sustentam tudo:

1. **O estado é um objeto simples** (`PipelineState`) que pode ser salvo e retomado a qualquer momento.
2. **Cada passo é independente e retentável.** Falhou? Só aquele passo é refeito; o que já deu certo fica.
3. **O modelo nunca é confiável.** Toda resposta passa por validação (zod) e por filtros contra lixo; o que vier ruim volta ao modelo com o motivo, ou é reparado campo a campo.

## 2. Organização do código

O projeto segue uma divisão hexagonal: o domínio não conhece o provedor, e o provedor não conhece o pipeline.

```
src/
├─ domain/                  regras e tipos, sem dependência de rede
│  ├─ errors.ts             erros do pacote
│  ├─ support.ts            apoio à decisão (opções, critérios, premissas)
│  └─ generation/
│     ├─ types.ts           PipelineState, Epic, UserStory, Usage, status
│     ├─ schemas.ts         schemas zod de cada saída do modelo (fonte única)
│     ├─ steps.ts           os passos do pacote, o contexto e onde cada um grava
│     └─ machine.ts         a máquina de estados de status
├─ ports/generation/        contratos
│  ├─ Provider.ts           interface que todo provedor implementa
│  ├─ PromptCatalog.ts      prompts do app, procurados antes dos do pacote
│  └─ structured.ts         saída estruturada tipada sobre qualquer provedor
├─ usecases/UseCase.ts      classe base dos casos de uso
├─ usecases/generation/     o que o pacote faz
│  ├─ Pipeline.ts           ordem, retentativas, contagem de tokens
│  ├─ workflow.ts           a lista de passos e suas regras de montagem
│  ├─ state.ts              cria o estado e desfaz artefatos para refazer
│  ├─ generateArtifact.ts   um artefato avulso, fora do pipeline
│  ├─ attempts.ts           o que o pipeline e o generateArtifact usam nas retentativas
│  ├─ validate.ts           validação e reparo progressivo
│  └─ generators/           um gerador por perfil
│     ├─ types.ts           contrato Generator
│     ├─ profile.ts         escolhe o gerador pelo profile
│     ├─ structured.ts      perfil "default"
│     └─ compact.ts         perfil "compact" (modelos locais pequenos)
├─ adapters/generation/     implementações dos contratos
│  ├─ OpenAICompatibleProvider.ts   provedor para APIs no formato Chat Completions
│  ├─ openai/               mensagens, leitura da resposta e classificação de erros do provedor
│  ├─ providers.ts          createProvider: configuração de cada serviço
│  └─ MockProvider.ts       provedor simulado, para testes
├─ prompts/                 prompts versionados (v1 e v2, pt-BR) e texts.ts, os demais textos
├─ export/                  exportação e importação de projetos (v1 a v4)
├─ json.ts                  leitura do JSON das respostas
├─ junk.ts                  detector de molde copiado, loop e itens repetidos
├─ sleep.ts                 espera que o cancelamento interrompe
├─ schema.ts                ajuste de JSON Schema para o modo estrito da OpenAI
├─ markdown.ts              artefatos em Markdown
└─ index.ts                 API pública
```

## 3. O estado

`PipelineState` guarda tudo:

| Campo                                                                 | O que é                                                                                                                                    |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`, `title`, `prompt`, `language`, `createdAt`, `provider`, `model` | Identificação e entrada. `language` é o idioma de **saída**.                                                                               |
| `documents`                                                           | Os cinco documentos, como objetos tipados (`expandedPrompt`, `requirementDocument`, `projectPlan`, `projectScope`, `projectArchitecture`). |
| `epics`                                                               | Cada épico tem `name`, `description`, `features`, `bdd`, `userStories`, o status desses dois e os `extras`.                                |
| `extras`                                                              | Resultado e status dos passos do app, pelo `kind`.                                                                                         |
| `status`                                                              | Status de cada documento e dos épicos.                                                                                                     |
| `errors`                                                              | A última mensagem de erro por passo (`bdd:<epicId>` para os de épico).                                                                     |
| `usage`                                                               | Total de tokens de entrada e saída gastos no projeto (ver seção 10).                                                                       |

`createState({ title, prompt, ... })` cria um estado vazio. O pacote o altera **no lugar** e chama `onChange(state)` a cada mudança: é aí que se persiste.

### Status e máquina de estados

Cada passo tem um status: `PENDING`, `DOING`, `SUCCESS`, `FAILURE` (e `SKIPPED`). A função `transition` em `domain/generation/machine.ts` é o **único** lugar que muda status:

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> DOING: START
    FAILURE --> DOING: START
    DOING --> SUCCESS: SUCCEED
    DOING --> FAILURE: FAIL
    SUCCESS --> PENDING: RESET
    FAILURE --> PENDING: RESET
```

`START` vale para qualquer coisa que não terminou: nunca rodou, falhou, ficou em `DOING` (processo interrompido) ou veio sem status de um banco. Só `SUCCESS` não reinicia sozinho. Uma transição inválida lança erro, o que pega bugs de lógica cedo.

## 4. Os passos

`listSteps`, em `domain/generation/steps.ts`, liga as definições de um `Workflow` ao estado e devolve a lista ordenada de **passos**. Um passo tem:

- `definition`: a `StepDefinition` (`kind`, `scope`, `promptRef`, `name`, `description`, `schema`, `uses`);
- `epicId`: presente só nos passos por épico;
- `status()` e `send(evento)`: leem e mudam o status;
- `context(mode)`: o texto de contexto montado a partir do estado;
- `save(value)` e `clear()`: gravam o objeto já validado, ou o apagam para refazer.

A ordem é a do workflow. No padrão: os 5 documentos, os épicos, **todo** o BDD, **todas** as histórias. O BDD vem antes porque as histórias o usam como contexto. Os passos por épico só aparecem depois que os épicos existem, por isso a lista é refeita a cada volta do pipeline.

### Contexto (`contextMode`)

Cada passo recebe o que seu `uses` lista (ou `usesPrevious`; ver [o que entra no contexto](como-expandir.md#o-que-entra-no-contexto)). Nos passos do pacote:

- `"accumulated"` (padrão no perfil `default`): nos documentos e nos épicos, o prompt original e todos os artefatos anteriores; no BDD e nas histórias, a descrição e as funcionalidades do épico (as histórias recebem também o BDD). É o comportamento do D.E.C.K.
- `"previous"` (padrão no perfil `compact`): nos documentos, só o artefato imediatamente anterior; nos épicos, só o contexto ampliado; no BDD e nas histórias, só a descrição do épico. É o comportamento do sofia-engine, e gasta menos tokens.

## 5. Executando o pipeline

### `runPipeline(state, options)`

```
para sempre:
  pega o primeiro passo que não está em SUCCESS e ainda não foi tentado nesta execução
  se não há mais: termina
  executa o passo
  se falhou e é um passo do projeto (documento ou épicos): para
```

Com `concurrency` maior que 1, os passos de épico rodam vários por vez. Cada um espera os do mesmo épico que cita; os passos do projeto continuam em série. Os passos de projeto colocados depois dos de épico só rodam se todos os de épico terminaram.

- Retoma de onde parou: passos em `SUCCESS` são pulados. Rodar de novo depois de uma falha só refaz o que falhou.
- Falha de **documento** ou de **épicos** para o pipeline (os passos seguintes dependem deles). Falha de **BDD** ou **histórias** de um épico não para: os outros épicos continuam. Sem o BDD, as histórias que o usariam como contexto ficam para a execução seguinte.
- Falha de artefato **não lança exceção**: o status vira `FAILURE` e o motivo vai para `state.errors`. Só erro de uso (por exemplo, sem `model`) lança.

### Um passo (`runStep`)

1. `START` → status `DOING`, `onChange`.
2. Chama o gerador do perfil escolhido.
3. Se deu certo: `save` grava o objeto, `SUCCEED` → `SUCCESS`, `onChange`.
4. Se deu errado: guarda a mensagem em `state.errors`, chama `onError` e, se ainda há tentativa e o erro é repetível, espera `retryDelayMs × nº da tentativa` e tenta de novo.

São 1 + `maxRetries` tentativas (padrão: 1 + 2). **Não se repete** erro de pedido (HTTP 4xx, exceto 408 e 429) nem timeout: repetir não mudaria o resultado.

Se a resposta veio ruim (`IncompleteResponseError`), a retentativa **inclui a resposta rejeitada e o motivo** na conversa ("Sua resposta foi rejeitada: ... Refaça corrigindo isso"), em vez de repetir o mesmo pedido às cegas.

`onChange` fica fora do `try`: se salvar falhar, isso não refaz a geração. Callbacks de diagnóstico (`onProgress`, `onError`) que lançarem são capturados e registrados no console; nunca derrubam o pipeline.

### `retryArtifact(state, options, kind, epicId?)`

Refaz um artefato e **só o que depende dele**:

| Refazer                | Apaga e refaz                                             |
| ---------------------- | --------------------------------------------------------- |
| um documento           | esse documento, os passos de projeto seguintes, os épicos |
| `epics`                | os épicos (com histórias e BDD)                           |
| `bdd` ou `userStories` | só esse artefato, no épico `epicId` ou em todos           |

Os [passos do app](como-expandir.md#refazer-um-passo) seguem a mesma regra, conforme o `scope`.

Aceita outro `provider` em `options`, para trocar de modelo na retentativa.

## 6. Perfil `default`: saída estruturada

`generators/structured.ts`. É o perfil para modelos capazes.

1. **Prompt.** `buildPrompt` monta o texto: catálogo do app, depois o `prompt` do passo, depois `src/prompts/v2/pt-BR`. A instrução de idioma entra aqui.
2. **Chamada tipada.** `chatStructured` converte o schema zod em JSON Schema e pede ao provedor um objeto naquele formato. Se o provedor implementa `chatWithStructuredOutput`, usa; senão cai em `chatWithTool` + zod (provedores antigos continuam funcionando).
3. **Validação.** `validate` roda o zod (forma, campos vazios) e depois `findJunk` (`junk.ts`), com os `filters` do app; no artefato inteiro, também o `check` do passo. `findJunk` detecta:
   - texto copiado do molde do prompt (`<descrição>`, ou só "benefício");
   - palavra repetida em loop ("etc etc etc etc");
   - uma lista que só repete o mesmo item. Se ela tem outros itens, as cópias (três ou mais) são descartadas sem perguntar ao modelo.
4. **Reparo progressivo** (`repair`, em `validate.ts`). Se há campos ruins, **só eles** são refeitos:
   - acha o menor trecho refazível: um item de lista (`features[2]`) ou um campo de topo (`overview`);
   - pede ao modelo só aquele trecho (tool `corrigir_trecho`), com o valor atual e o motivo;
   - valida o trecho novo e, se serve, grava no lugar;
   - até 3 rodadas; no fim, um item que não se conserta é **descartado** se a lista tiver outros itens;
   - se nada se aproveita, o erro sobe e o passo inteiro é retentado.

O erro leva o caminho do campo (`features[0].scenarios[0].then`), o que torna as mensagens e os reparos precisos.

## 7. Perfil `compact`: modelos locais pequenos

`generators/compact.ts`. Medido com `ibm/granite-4-h-tiny`.

**Problema.** Um modelo pequeno se perde, ou passa do limite de tokens, ao preencher um artefato inteiro.

**Solução.** Uma chamada por campo de topo do schema (`overview`, depois `features`, depois `flows`…), com o mesmo prompt do perfil `default`. Cada pedido leva um resumo do que já foi preenchido. No fim, o objeto passa pelo mesmo `repair` da seção 6.

A classe `DraftByField` monta o rascunho com três métodos:

| Método       | Papel                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `ask`        | Uma chamada para um campo.                                                                                                     |
| `fill`       | Pede o campo. Se a resposta for cortada, pede de novo, mais curta. Se vier ilegível, deixa o campo ausente e `repair` o refaz. |
| `addMissing` | Segunda pergunta: o que está no material e não está na lista. Soma só itens com nome novo.                                     |

### Por que só o artefato anterior

Com todos os artefatos no contexto, o pedido dos épicos ocupou 8.089 dos 8.192 tokens com que o LM Studio carregou o modelo, e a resposta saiu cortada nas três tentativas. Com `contextMode: "previous"`, o mesmo pedido teve 1.541 tokens. O custo é que o briefing só chega ao primeiro documento; o resto do projeto depende do que ele registrou.

### Por que a segunda pergunta

O BDD e as histórias só recebem a descrição do épico. Um fato do material que não entra na lista de épicos não volta mais. Por isso `addMissing` roda só nas duas listas que alimentam o resto (o `keyList` do passo): as funcionalidades do primeiro documento e os épicos. São duas chamadas a mais por projeto.

Ela é um extra: se a resposta vier ruim, fica a lista que já existe. As medições estão em [`benchmark.md`](benchmark.md).

### Limites

- Precisa de um modelo que preencha JSON Schema; os minúsculos (350M) não servem.
- Um campo cortado duas vezes seguidas faz o passo inteiro recomeçar.
- O material precisa caber no contexto do modelo.

## 8. Provedores

### O contrato (`ports/generation/Provider.ts`)

```ts
interface Provider {
  chat(messages, model, onChunk?, onUsage?, signal?): Promise<string>;
  chatWithStructuredOutput?(messages, model, schema, options?): Promise<T>; // opcional
  chatWithTool(messages, model, tool, onChunk?, onUsage?, signal?): Promise<string>;
}
```

Trocar de provedor é passar outra instância. Um provedor próprio só precisa implementar esta interface.

### `createProvider` (`adapters/generation/providers.ts`)

| Provedor     | URL padrão             | Modo de saída estruturada | Observações                                   |
| ------------ | ---------------------- | ------------------------- | --------------------------------------------- |
| `openai`     | `api.openai.com/v1`    | `structured_outputs`      | schema estrito; remove `openai/` do modelo    |
| `anthropic`  | `api.anthropic.com/v1` | `tools`                   | endpoint compatível com OpenAI                |
| `openrouter` | `openrouter.ai/api/v1` | `tools`                   | cabeçalhos de identificação                   |
| `ollama`     | `localhost:11434/v1`   | `json_schema`             | `max_tokens` 2048; `temperature` 0,2 em texto |
| `lmstudio`   | `localhost:1234/v1`    | `json_schema`             | idem; aceita `baseURL` de outra máquina       |

A chave de API **nunca** é guardada pelo pacote nem exportada.

### `OpenAICompatibleProvider`

Fala o protocolo Chat Completions, o que cobre todos os provedores acima. Pontos importantes:

- **Estratégias em cascata.** Começa pelo modo do provedor (`schema` ou `tool`). Se o servidor **recusar o pedido** (HTTP 400/422, ou 404 que cite `tool`, `response_format` ou `parameter`, como no OpenRouter), tenta a próxima: `schema` → `tool` (`tool_choice: "required"`) → `tool` com `"auto"` → só texto, com o JSON Schema escrito na mensagem. A estratégia que funcionou fica guardada por modelo.
- **Adaptação ao servidor.** Quando a mensagem de erro diz que o servidor não aceita algo removível (papel `system`, `parallel_tool_calls`, `stream_options`), o pacote tira aquilo e repete, uma vez por item e por modelo.
- **Streaming.** Com `onChunk`, a resposta vem em stream e o texto parcial é entregue acumulado. O timeout cobre até a resposta começar (carga do modelo no LM Studio) e, depois, o tempo entre um pedaço e outro: se o stream parar por 10 min, a conexão é cortada e vira erro de timeout.
- **Raciocínio.** O conteúdo entre `<think>…</think>` é removido, inclusive um `<think>` ainda aberto durante o stream.
- **Recusa e corte.** Em saída estruturada, recusa do modelo vira `ModelRefusalError` e resposta cortada por `max_tokens` vira `ResponseTruncatedError` (em vez de um "JSON inválido" confuso).
- **Modo estrito da OpenAI.** O schema é ajustado (`schema.ts`) e os `null` dos campos opcionais são removidos na volta.
- **Tentativas de rede.** Falha transitória (conexão, 429, 502 ou mais) é repetida uma vez após 2 s, ou após o tempo que o servidor pedir em `Retry-After` (até 60 s). Timeout (10 min por chamada) não é repetido.

### `MockProvider`

Provedor sem rede para testes. Por padrão responde com um JSON mínimo válido para o schema pedido; aceita um `handler` para controlar respostas e simular erros, e guarda as chamadas em `calls`.

## 9. Prompts

`src/prompts/` guarda os prompts versionados (`v2/pt-BR` é o que o pacote usa; `v1/pt-BR` guarda os originais) e `texts.ts`, os outros textos enviados ao modelo. `getPrompt(chave, parâmetros, locale?, catálogo?)` monta o texto e `getToolDefinition(chave)` devolve a tool. Pedir um idioma que não existe lança `PromptLocaleNotAvailableError`. Texto novo de prompt = nova versão, para não mudar silenciosamente o comportamento de projetos já gerados.

Os **schemas** das saídas moram em `domain/generation/schemas.ts` e são a fonte única: dele saem o JSON Schema enviado ao modelo, a validação e os tipos do estado.

## 10. Tokens gastos

Cada requisição que o servidor informa (`usage.prompt_tokens` e `completion_tokens`) é somada em `state.usage`:

- o total é acumulado e inclui retentativas, correções de campo e `retryArtifact`;
- chega junto do `onChange` seguinte, então é salvo com o resto do estado;
- vai no export (`generation.usage`) e volta no import;
- fica ausente se o servidor não informar. Em streaming, o pacote pede `stream_options.include_usage`;
- tokens de raciocínio contam como saída.

Para saber o gasto de uma execução, subtraia o total anterior.

## 11. Exportação e importação

`exportProject(state)` gera um objeto JSON; `importProject(json)` o lê de volta.

- **Formato v3:** app de origem, decisões, premissas, riscos, prioridades e andamento das histórias. **v4** é o v3 com o que o app acrescentou, e só sai quando há algo assim; ver [formato-do-projeto.md](formato-do-projeto.md). **v2** tinha só documentos e BDD como objetos tipados. **v1** (0.1.x) guardava a string JSON do modelo; o import converte o v1 e dá erro claro se o conteúdo não bater.
- **Seguro por construção:** os campos são copiados um a um (nunca `...state`) e o schema é `strict`. Nada fora do formato, como uma chave de API, entra no arquivo, e campos desconhecidos na importação são rejeitados. A exceção, no v4, é o conteúdo do app: `extras` e campos a mais em documentos e BDD.
- **Ids:** por padrão a importação gera ids novos e guarda o antigo em `originalId`; `preserveIds: true` mantém os do arquivo.
- `parseDocument` e `parseDocuments` leem documentos guardados como string por versões antigas, úteis para migrar dados salvos.
- `artifactToMarkdown` converte um artefato em Markdown legível.

## 12. Erros

| Erro                                                   | Quando                                                   | Repete?                       |
| ------------------------------------------------------ | -------------------------------------------------------- | ----------------------------- |
| `IncompleteResponseError`                              | JSON inválido, campos ausentes ou vazios, lixo detectado | sim, com o motivo na conversa |
| `EmptyResponseError`                                   | resposta vazia                                           | sim                           |
| `ResponseTruncatedError`                               | cortada pelo limite de tokens                            | sim                           |
| `ModelRefusalError`                                    | o modelo recusou responder                               | sim                           |
| erros HTTP 4xx do provedor                             | pedido inválido, chave errada, modelo inexistente        | não                           |
| timeout                                                | 10 minutos sem resposta ou sem texto novo no stream      | não                           |
| `MissingModelError`                                    | sem `model` nas opções nem em `state.model`              | lança                         |
| `EpicNotFoundError`                                    | `retryArtifact` com um `epicId` que não está no projeto  | lança                         |
| `UnknownStepError`, `WorkflowError`                    | `kind` desconhecido ou lista de passos inválida          | lança                         |
| `PromptNotFoundError`, `PromptLocaleNotAvailableError` | prompt ou idioma inexistente                             | lança                         |
| `InvalidExportError`, `UnsupportedSchemaVersionError`  | importação de arquivo inválido                           | lança                         |

"Repete" refere-se às retentativas do pipeline. Os primeiros erros da lista não lançam para quem chamou `runPipeline`: terminam em `FAILURE` com o motivo em `state.errors`.

## 13. Como estender

**Novo provedor.** Implemente `Provider` (`chat` e `chatWithTool` bastam; `chatWithStructuredOutput` é opcional). Chame `onUsage` quando souber os tokens. Se for compatível com Chat Completions, normalmente basta uma entrada em `CONFIG` e `PROVIDER_URLS` em `providers.ts`.

**Passos, prompts, validação, modelo, textos e gerador do app.** Não exigem mudar o pacote: [como-expandir.md](como-expandir.md).

**Novo perfil do pacote.** Escreva um `Generator` em `usecases/generation/generators/`, de preferência com `generateFrom`, e registre o nome em `Profile` e em `generatorFor`.

**Novo artefato do pacote.** Adicione o schema e a saída em `schemas.ts` (`OUTPUTS`), o prompt em `prompts/` e o passo em `DEFAULT_STEPS`. Um documento novo também entra em `types.ts` (`DOCUMENT_KIND_VALUES` e `Documents`) e em `export/schema.ts`. Sem isso, o arquivo é exportado, mas não importa de volta.

**Novo modelo local.** Nada a fazer. Ajuste amostragem (`sampling`, `chatSampling`) se o modelo entrar em loop; os valores atuais foram medidos com o `granite4:350m`.

## 14. Testes

`pnpm test` roda tudo sem rede (provedores simulados). Arquivos em `test/`:

| Arquivo                                                  | O que cobre                                                                                              |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `machine.test.ts`                                        | transições de status                                                                                     |
| `pipeline.test.ts`                                       | ordem, retomada, retentativas, reparo, perfil `compact` (campo a campo, campo cortado, segunda pergunta) |
| `providers.test.ts`                                      | estratégias, adaptação ao servidor, streaming, recusa e corte                                            |
| `usage.test.ts`                                          | contagem de tokens e preservação no export                                                               |
| `flow.test.ts`                                           | fluxos completos do D.E.C.K e do Sofia, com export/import v1 e v2                                        |
| `workflow.test.ts`, `expansion.test.ts`                  | passos do app, `check`, `filters`, gerador próprio, textos e idioma                                      |
| `export-v4.test.ts`, `guide.test.ts`                     | formato v4; exemplos de [como-expandir.md](como-expandir.md)                                             |
| `export.test.ts`                                         | exportação, importação, migração v1 → v2                                                                 |
| `repair.test.ts`                                         | reparo de listas, leitura da resposta, modo estrito                                                      |
| `prompts.test.ts`, `markdown.test.ts`, `package.test.ts` | prompts, Markdown, pacote publicado                                                                      |

Para verificar tudo: `pnpm test`, `pnpm lint` (oxlint e `tsc --noEmit`) e `pnpm fmt:check`.
