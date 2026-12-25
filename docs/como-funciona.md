# Como o `@tklsn/generation-core` funciona

Este documento explica por que o pacote é assim: organização, decisões, estado, contrato do provedor, erros, onde mexer e testes. O uso (instalação, exemplos, opções) está no [README](../README.md); as medições por modelo estão em [benchmark.md](benchmark.md); por onde cada chamada passa e o que cada classe faz, em [howtowork.md](howtowork.md); como um app adiciona passos, em [como-expandir.md](como-expandir.md).

## O que o pacote faz

A partir de uma ideia em texto ("app de controle de gastos pessoais"), ele gera, chamando um modelo de linguagem, um projeto de software completo:

```
ideia
  └─ contexto ampliado → requisitos → plano → escopo → arquitetura      (5 documentos)
        └─ épicos
             └─ por épico: cenários BDD → histórias de usuário
```

O pacote **não** acessa banco, disco, rede (além do provedor de IA), Electron nem DOM. Ele recebe um provedor de IA e um objeto de estado, altera o estado no lugar e avisa cada mudança. Quem o usa decide onde salvar.

Três ideias sustentam tudo:

1. **O estado é um objeto simples** (`PipelineState`) que pode ser salvo e retomado a qualquer momento.
2. **Cada passo é independente e retentável.** Falhou? Só aquele passo é refeito; o que já deu certo fica.
3. **O modelo nunca é confiável.** Toda resposta passa por validação (zod) e por filtros contra lixo; o que vier ruim volta ao modelo com o motivo, ou é reparado campo a campo.

## Organização do código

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
│  ├─ Pipeline.ts           ordem, estado e contagem de tokens
│  ├─ workflow.ts           a lista de passos e suas regras de montagem
│  ├─ state.ts              cria o estado e desfaz artefatos para refazer
│  ├─ generateArtifact.ts   um artefato avulso, fora do pipeline
│  ├─ attempts.ts           retentativas do pipeline e do generateArtifact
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

## O estado

`PipelineState` guarda tudo:

| Campo                                                                 | O que é                                                                                                                                    |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`, `title`, `prompt`, `language`, `createdAt`, `provider`, `model` | Identificação e entrada. `language` é o idioma de **saída**.                                                                               |
| `documents`                                                           | Os cinco documentos, como objetos tipados (`expandedPrompt`, `requirementDocument`, `projectPlan`, `projectScope`, `projectArchitecture`). |
| `epics`                                                               | Cada épico tem `name`, `description`, `features`, `bdd`, `userStories`, o status desses dois e os `extras`.                                |
| `extras`                                                              | Resultado e status dos passos do app, pelo `kind`.                                                                                         |
| `status`                                                              | Status de cada documento e dos épicos.                                                                                                     |
| `errors`                                                              | A última mensagem de erro por passo (`bdd:<epicId>` para os de épico).                                                                     |
| `usage`                                                               | Total de tokens de entrada e saída gastos no projeto (ver [tokens gastos](../README.md#tokens-gastos)).                                    |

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

## Os passos

`listSteps`, em `domain/generation/steps.ts`, liga as definições de um `Workflow` ao estado e devolve a lista ordenada de **passos**. Um passo tem:

- `definition`: a `StepDefinition` (`kind`, `scope`, `promptRef`, `name`, `description`, `schema`, `uses`);
- `epicId`: presente só nos passos por épico;
- `status()` e `send(evento)`: leem e mudam o status;
- `context(mode)`: o texto de contexto montado a partir do estado;
- `save(value)` e `clear()`: gravam o objeto já validado, ou o apagam para refazer.

A ordem é a do workflow. No padrão: os 5 documentos, os épicos, **todo** o BDD, **todas** as histórias. O BDD vem antes porque as histórias o usam como contexto. Os passos por épico só aparecem depois que os épicos existem, por isso a lista é refeita a cada volta do pipeline.

### Contexto por passo

Cada passo recebe o que seu `uses` lista ou, em `previous`, o seu `usesPrevious` (ver [o que entra no contexto](como-expandir.md#o-que-entra-no-contexto)). O que isso dá nos passos do pacote está em [`contextMode`](../README.md#contextmode).

## Perfil `compact`: por que é assim

`generators/compact.ts`, medido com `ibm/granite-4-h-tiny`. Um modelo pequeno não dá conta de um artefato inteiro, por isso o perfil faz uma chamada por campo ([`DraftByField`](howtowork.md#draftbyfield)). O uso e os limites estão no [README](../README.md#perfil-compact).

### Por que só o artefato anterior

Com todos os artefatos no contexto, o pedido dos épicos ocupou 8.089 dos 8.192 tokens com que o LM Studio carregou o modelo, e a resposta saiu cortada nas três tentativas. Com `contextMode: "previous"`, o mesmo pedido teve 1.541 tokens. O custo é que o briefing só chega ao primeiro documento; o resto do projeto depende do que ele registrou.

### Por que a segunda pergunta

O BDD e as histórias só recebem a descrição do épico. Um fato do material que não entra na lista de épicos não volta mais. Por isso `addMissing` roda só nas duas listas que alimentam o resto (o `keyList` do passo): as funcionalidades do primeiro documento e os épicos. São duas chamadas a mais por projeto.

As medições estão em [`benchmark.md`](benchmark.md).

## Provedores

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
| `openrouter` | `openrouter.ai/api/v1` | `tools`                   | não identifica o app; veja abaixo             |
| `ollama`     | `localhost:11434/v1`   | `json_schema`             | `max_tokens` 2048; `temperature` 0,2 em texto |
| `lmstudio`   | `localhost:1234/v1`    | `json_schema`             | idem; aceita `baseURL` de outra máquina       |

A chave de API **nunca** é guardada pelo pacote nem exportada.

`defaultHeaders` soma cabeçalhos aos do provedor. No OpenRouter, serve para identificar o seu app:

```ts
createProvider({
  provider: "openrouter",
  apiKey,
  defaultHeaders: { "HTTP-Referer": "https://meu-app.com", "X-Title": "Meu app" },
});
```

Os servidores locais enviam `max_tokens: 2048`: sem isso, um modelo em loop só para no timeout de 10 min. Em texto livre (`chat`), usam `temperature: 0.2`, porque com o padrão do servidor o granite desvia de idioma e de assunto. Na saída estruturada, temperatura baixa e `frequency_penalty` fizeram o `granite4:350m` entrar em loop, então vale o padrão do servidor.

Todos são atendidos por um só [`OpenAICompatibleProvider`](howtowork.md#openaicompatibleprovider). Para testes, há o [`MockProvider`](howtowork.md#mockprovider).

## Prompts e schemas

`src/prompts/` guarda os prompts versionados (`v2/pt-BR` é o que o pacote usa; `v1/pt-BR` guarda os originais) e `texts.ts`, os outros textos enviados ao modelo. `getPrompt(chave, parâmetros, locale?, catálogo?)` monta o texto e `getToolDefinition(chave)` devolve a tool. Texto novo de prompt = nova versão, para não mudar silenciosamente o comportamento de projetos já gerados.

Os **schemas** das saídas moram em `domain/generation/schemas.ts` e são a fonte única: dele saem o JSON Schema enviado ao modelo, a validação e os tipos do estado.

## Erros

| Erro                            | Quando                                                        | Repete?                       |
| ------------------------------- | ------------------------------------------------------------- | ----------------------------- |
| `IncompleteResponseError`       | JSON inválido, campos ausentes ou vazios, lixo detectado      | sim, com o motivo na conversa |
| `EmptyResponseError`            | resposta vazia                                                | sim                           |
| `ResponseTruncatedError`        | cortada pelo limite de tokens                                 | sim                           |
| `ModelRefusalError`             | o modelo recusou responder                                    | sim                           |
| erros HTTP 4xx do provedor      | pedido inválido, chave errada, modelo inexistente             | não, exceto 408 e 429         |
| timeout                         | 10 minutos sem resposta ou sem texto novo no stream           | não                           |
| `MissingModelError`             | sem `model` nas opções nem em `state.model`                   | lança                         |
| `EpicNotFoundError`             | `retryArtifact` com um `epicId` que não está no projeto       | lança                         |
| `UnknownStepError`              | `kind` que não está no `workflow`                             | lança                         |
| `WorkflowError`                 | lista de passos inválida, em `add`, `change` e `remove`       | lança                         |
| `PromptNotFoundError`           | chave de prompt inexistente, antes de gerar e em `getPrompt`  | lança                         |
| `PromptLocaleNotAvailableError` | prompt inexistente no idioma, antes de gerar e em `getPrompt` | lança                         |
| `InvalidExportError`            | importação de arquivo que não segue o formato                 | lança                         |
| `UnsupportedSchemaVersionError` | importação de arquivo de versão desconhecida                  | lança                         |

"Repete" refere-se às retentativas do pipeline. Os primeiros erros da lista não lançam para quem chamou `runPipeline`: terminam em `FAILURE` com o motivo em `state.errors`. `IncompleteResponseError` traz `issues` (os campos ruins) e `value` (o que veio), e é com eles que o [`Repair`](howtowork.md#repair) corrige só uma parte.

## Como estender

**Novo provedor.** Implemente `Provider` (`chat` e `chatWithTool` bastam; `chatWithStructuredOutput` é opcional). Chame `onUsage` quando souber os tokens. Se for compatível com Chat Completions, normalmente basta uma entrada em `CONFIG` e `PROVIDER_URLS` em `providers.ts`.

**Passos, prompts, validação, modelo, textos e gerador do app.** Não exigem mudar o pacote: [como-expandir.md](como-expandir.md).

**Novo perfil do pacote.** Escreva um `Generator` em `usecases/generation/generators/`, de preferência com `generateFrom`, e registre o nome em `Profile` e em `generatorFor`.

**Novo artefato do pacote.** Adicione o schema e a saída em `schemas.ts` (`OUTPUTS`), o prompt em `prompts/` e o passo em `DEFAULT_STEPS`. Um documento novo também entra em `types.ts` (`DOCUMENT_KIND_VALUES` e `Documents`) e em `export/schema.ts`. Sem isso, o arquivo é exportado, mas não importa de volta.

**Novo modelo local.** Nada a fazer. Se o modelo entrar em loop, ajuste a amostragem em `providers.ts`: `sampling` e `chatSampling` são constantes de lá, não opções de `createProvider`. Os valores atuais foram medidos com o `granite4:350m`.

## Testes

`pnpm test` roda tudo sem rede (provedores simulados). Arquivos em `test/`:

| Arquivo                                 | O que cobre                                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `machine.test.ts`                       | transições de status                                                                                        |
| `pipeline.test.ts`                      | ordem, retomada, retentativas, reparo, perfil `compact` (campo a campo, campo cortado, segunda pergunta)    |
| `providers.test.ts`                     | estratégias, adaptação ao servidor, streaming, recusa e corte                                               |
| `usage.test.ts`                         | contagem de tokens e preservação no export                                                                  |
| `flow.test.ts`                          | fluxos completos de um app: gerar, salvar, falhar, retomar, exportar e importar (inclusive um arquivo v1)   |
| `workflow.test.ts`, `expansion.test.ts` | passos do app, montagem, estado trocado no `onChange`, `check`, `filters`, gerador próprio, textos e idioma |
| `export-v4.test.ts`, `guide.test.ts`    | formato v4; exemplos de [como-expandir.md](como-expandir.md)                                                |
| `export.test.ts`                        | exportação, importação, migração v1 → v2                                                                    |
| `repair.test.ts`                        | reparo de listas, leitura da resposta, modo estrito                                                         |
| `prompts.test.ts`, `markdown.test.ts`   | prompts, Markdown                                                                                           |
| `catalog.test.ts`                       | catálogo de prompts do app, `generateArtifact`                                                              |
| `concurrency.test.ts`                   | passos de épico em paralelo, pedidos simultâneos no provedor                                                |
| `cancel.test.ts`                        | cancelamento no pipeline, no provedor e no `generateArtifact`                                               |
| `package.test.ts`                       | o código não usa Electron, Dexie, Prisma nem APIs do navegador, e não tem chaves                            |

Para verificar tudo: `pnpm test`, `pnpm lint` (oxlint e `tsc --noEmit`) e `pnpm fmt:check`.
