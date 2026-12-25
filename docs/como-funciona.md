# Como o `@tklsn/generation-core` funciona

Este documento explica o pacote por dentro: o que ele faz, como o código está organizado, o que acontece em cada chamada e onde mexer para estender. O uso (instalação, exemplos, opções) está no [README](../README.md); as medições por modelo estão em [benchmark.md](benchmark.md).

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
│  └─ generation/
│     ├─ types.ts           PipelineState, Epic, UserStory, Usage, status
│     ├─ schemas.ts         schemas zod de cada saída do modelo (fonte única)
│     ├─ steps.ts           a lista de passos, ordem e contexto de cada um
│     └─ machine.ts         a máquina de estados de status
├─ ports/generation/        contratos
│  ├─ Provider.ts           interface que todo provedor implementa
│  └─ structured.ts         saída estruturada tipada sobre qualquer provedor
├─ usecases/generation/     o que o pacote faz
│  ├─ Pipeline.ts           ordem, retentativas, estado, contagem de tokens
│  ├─ attempts.ts           o que o pipeline e o generateArtifact usam nas retentativas
│  ├─ validate.ts           validação e reparo progressivo
│  └─ generators/           um gerador por perfil
│     ├─ types.ts           contrato Generator
│     ├─ structured.ts      perfil "default"
│     └─ compact/           perfil "compact" (modelos minúsculos)
├─ adapters/generation/     implementações dos contratos
│  ├─ OpenAICompatibleProvider.ts   provedor para APIs no formato Chat Completions
│  ├─ openai/               texto, mensagens e classificação de erros do provedor
│  ├─ providers.ts          createProvider: configuração de cada serviço
│  └─ MockProvider.ts       provedor simulado, para testes
├─ prompts/                 prompts versionados (v1, pt-BR)
├─ export/                  exportação e importação de projetos (v1 e v2)
├─ json.ts                  leitura de JSON, JSON parcial e detector de lixo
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
| `epics`                                                               | Cada épico tem `name`, `description`, `features`, `bdd`, `userStories` e o status dos seus dois artefatos.                                 |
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

`domain/generation/steps.ts` transforma o estado em uma lista ordenada de **passos** (`listSteps`). Um passo é um objeto com tudo o que o gerador precisa:

- `kind`: o artefato (`expandedPrompt`, ..., `epics`, `bdd`, `userStories`);
- `epicId`: presente só nos passos por épico;
- `promptRef`, `name`, `description`: qual prompt usar e como a tool se chama;
- `schema`: o schema zod que valida e tipa a saída;
- `context(mode)`: o texto de contexto montado a partir do estado;
- `save(value)`: grava no estado o objeto já validado.

A ordem é fixa: os 5 documentos, os épicos, **todo** o BDD, **todas** as histórias. O BDD vem antes porque as histórias o usam como contexto. Os passos por épico só aparecem depois que os épicos existem, por isso a lista é refeita a cada volta do pipeline.

### Contexto (`contextMode`)

Cada passo recebe parte do que já foi gerado:

- `"accumulated"` (padrão): o prompt original e todos os artefatos anteriores. É o comportamento do D.E.C.K.
- `"previous"`: só o artefato imediatamente anterior. É o comportamento do sofia-engine, e gasta menos tokens.

O perfil `compact` ignora esse modo (ver seção 7).

## 5. Executando o pipeline

### `runPipeline(state, options)`

```
para sempre:
  pega o primeiro passo que não está em SUCCESS e ainda não foi tentado nesta execução
  se não há mais: termina
  executa o passo
  se falhou e é um passo do projeto (documento ou épicos): para
```

Com `concurrency` maior que 1, os passos de épico rodam vários por vez. As histórias esperam o BDD do mesmo épico; os passos do projeto continuam em série.

- Retoma de onde parou: passos em `SUCCESS` são pulados. Rodar de novo depois de uma falha só refaz o que falhou.
- Falha de **documento** ou de **épicos** para o pipeline (os passos seguintes dependem deles). Falha de **BDD** ou **histórias** de um épico não para: os outros épicos continuam.
- Falha de artefato **não lança exceção**: o status vira `FAILURE` e o motivo vai para `state.errors`. Só erro de uso (por exemplo, sem `model`) lança.

### Um passo (`execute`)

1. `START` → status `DOING`, `onChange`.
2. Chama o gerador do perfil escolhido.
3. Se deu certo: `save` grava o objeto, `SUCCEED` → `SUCCESS`, `onChange`.
4. Se deu errado: guarda a mensagem em `state.errors`, chama `onError` e, se ainda há tentativa e o erro é repetível, espera `retryDelayMs × nº da tentativa` e tenta de novo.

São 1 + `maxRetries` tentativas (padrão: 1 + 2). **Não se repete** erro de pedido (HTTP 4xx, exceto 408 e 429) nem timeout: repetir não mudaria o resultado.

Se a resposta veio ruim (`IncompleteResponseError`), a retentativa **inclui a resposta rejeitada e o motivo** na conversa ("Sua resposta foi rejeitada: ... Refaça corrigindo isso"), em vez de repetir o mesmo pedido às cegas.

`onChange` fica fora do `try`: se salvar falhar, isso não refaz a geração. Callbacks de diagnóstico (`onProgress`, `onError`) que lançarem são capturados e registrados no console; nunca derrubam o pipeline.

### `retryArtifact(state, options, kind, epicId?)`

Refaz um artefato e **só o que depende dele**:

| Refazer                | Apaga e refaz                                                 |
| ---------------------- | ------------------------------------------------------------- |
| um documento           | esse documento, os seguintes, os épicos (com histórias e BDD) |
| `epics`                | os épicos (com histórias e BDD)                               |
| `bdd` ou `userStories` | só esse artefato, no épico `epicId` ou em todos               |

Aceita outro `provider` em `options`, para trocar de modelo na retentativa.

## 6. Perfil `default`: saída estruturada

`generators/structured.ts`. É o perfil para modelos capazes.

1. **Prompt.** `getPrompt(step.promptRef, { context, general_instructions, lang })` monta o texto (prompts versionados em `src/prompts/v1/pt-BR`). A instrução de idioma entra aqui.
2. **Chamada tipada.** `chatStructured` converte o schema zod em JSON Schema e pede ao provedor um objeto naquele formato. Se o provedor implementa `chatWithStructuredOutput`, usa; senão cai em `chatWithTool` + zod (provedores antigos continuam funcionando).
3. **Validação.** `validate` roda o zod (forma, campos vazios) e depois `findJunk` (`json.ts`), que detecta:
   - texto copiado do molde do prompt (`<descrição>`, "texto de exemplo");
   - palavra repetida em loop ("etc etc etc etc");
   - o mesmo item repetido três vezes ou mais numa lista.
4. **Reparo progressivo** (`repair`, em `validate.ts`). Se há campos ruins, **só eles** são refeitos:
   - acha o menor trecho refazível: um item de lista (`features[2]`) ou um campo de topo (`overview`);
   - pede ao modelo só aquele trecho (tool `corrigir_trecho`), com o valor atual e o motivo;
   - valida o trecho novo e, se serve, grava no lugar;
   - até 3 rodadas; no fim, um item que não se conserta é **descartado** se a lista tiver outros itens;
   - se nada se aproveita, o erro sobe e o passo inteiro é retentado.

O erro leva o caminho do campo (`features[0].scenarios[0].then`), o que torna as mensagens e os reparos precisos.

## 7. Perfil `compact`: modelos minúsculos

`generators/compact/`. Medido com `granite4:350m` (350 milhões de parâmetros).

**Problema.** Um modelo desse tamanho não preenche JSON Schema nem segue instruções longas: copia as descrições do schema, repete frases, desvia de assunto. Mas **imita bem um exemplo resolvido**.

**Solução.** Cada chamada é uma pergunta curta em texto puro (`provider.chat`), precedida de exemplos de **outro assunto**. O código monta o objeto tipado a partir das respostas.

### A pergunta

Formato de brevidade, com campos fixos (como fraseologia de aviação):

```
SIS: sistema de controle de gastos pessoais. ÁREA: Metas. LISTAR: funcionalidades. MÍNIMO: 3.
```

Medido: rendeu mais funcionalidades que frases completas (12,7 contra 9,3 em média) e foi um pouco mais rápido.

### Os módulos

| Arquivo        | Papel                                                                                          |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `shots.ts`     | Os exemplos resolvidos de cada tipo de pergunta (`SHOTS`). Pares pergunta/resposta.            |
| `text.ts`      | Leitura da resposta: `parseLines`, `key` (chave de repetição), `fresh`, `each`.                |
| `writer.ts`    | `createWriter(say, state)`: monta a pergunta, manda com os exemplos, e expõe `items` e `text`. |
| `documents.ts` | A "receita" de cada documento: que perguntas fazer e como montar o objeto.                     |
| `epics.ts`     | BDD e histórias de um épico.                                                                   |
| `index.ts`     | `generateCompact`: escolhe a receita, monta o objeto e o valida.                               |

### Sem máximo, só piso

`items(tópico, pergunta, min)` pede uma lista e **aceita tudo que o modelo der**. O `min` é só um piso: abaixo dele, pergunta de novo acrescentando `SEM REPETIR: a; b; c.` com o que já veio, e repete até o modelo não ter nada novo. Nenhum limite superior existe no código. O tamanho da lista que o modelo devolve acompanha o tamanho da lista no **exemplo** (exemplo longo rende lista longa).

### Limpeza de respostas (`parseLines`)

Cada linha da resposta é limpa (numeração, negrito, aspas) e descartada se for:

- título terminado em `:`, ou recusa ("claro", "como uma IA", "I'm");
- repetição de uma linha já vista, comparando por `key`: os radicais de 5 letras das palavras, sem acento nem ordem ("Relatório de gasto" = "Gastos: relatórios");
- cópia de uma linha do próprio exemplo. Por isso os exemplos usam itens específicos do assunto deles, nada genérico como "Relatórios".

O rótulo `SIS` é trocado por "sistema" na resposta: modelos pequenos o tratavam como nome do produto.

### Receitas

- **Funcionalidades:** pede áreas (mínimo 5), depois funcionalidades por área (mínimo 3), depois uma descrição por funcionalidade. Perguntar 10 de uma vez fazia o modelo girar em torno do mesmo item; por área dá variedade.
- **Documentos:** reaproveitam as funcionalidades (`RF-1…`, prioridade por ordem de aparição), o resumo e as listas. O que o modelo não sabe decidir é preenchido pelo código (prioridade, categoria `qualidade`, tecnologia `"A definir"`, que o modelo inventava repetidamente).
- **Épicos:** áreas viram épicos (mínimo 5), cada um com descrição e funcionalidades.
- **BDD e histórias:** pedidos **por funcionalidade do épico**, não pelo épico inteiro. Pergunta estreita rende mais itens e o modelo desvia menos. Cada funcionalidade gera ações (cenários BDD) e desejos (histórias); cada desejo gera critérios e subtarefas.

No fim, o objeto montado ainda passa por `validate` como no `default`.

### Limites

Com 350M, o português tem erros, há ideias repetidas e às vezes sai do assunto. Revise antes de usar. O custo é alto em número de chamadas: um projeto completo faz centenas, ou mais de mil com um modelo grande sem teto.

## 8. Provedores

### O contrato (`ports/generation/Provider.ts`)

```ts
interface Provider {
  chat(messages, model, onChunk?, onUsage?): Promise<string>;
  chatWithStructuredOutput?(messages, model, schema, options?): Promise<T>; // opcional
  chatWithTool(messages, model, tool, onChunk?, onUsage?): Promise<string>;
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

- **Estratégias em cascata.** Começa pelo modo do provedor (`schema` ou `tool`). Se o servidor **recusar o pedido** (HTTP 400/422, ou 404 do OpenRouter), tenta a próxima: `schema` → `tool` (`tool_choice: "required"`) → `tool` com `"auto"` → só texto, com o JSON Schema escrito na mensagem. A estratégia que funcionou fica guardada por modelo.
- **Adaptação ao servidor.** Quando a mensagem de erro diz que o servidor não aceita algo removível (papel `system`, `parallel_tool_calls`, `stream_options`), o pacote tira aquilo e repete, uma vez por item e por modelo.
- **Streaming.** Com `onChunk`, a resposta vem em stream e o texto parcial é entregue acumulado. O timeout do SDK cobre só até os cabeçalhos (carga do modelo no LM Studio); depois o stream corre livre.
- **Raciocínio.** O conteúdo entre `<think>…</think>` é removido, inclusive um `<think>` ainda aberto durante o stream.
- **Recusa e corte.** Em saída estruturada, recusa do modelo vira `ModelRefusalError` e resposta cortada por `max_tokens` vira `ResponseTruncatedError` (em vez de um "JSON inválido" confuso).
- **Modo estrito da OpenAI.** O schema é ajustado (`schema.ts`) e os `null` dos campos opcionais são removidos na volta.
- **Tentativas de rede.** Falha transitória (conexão, 429, 502 ou mais) é repetida uma vez após 2 s. Timeout (10 min por chamada) não é repetido.

### `MockProvider`

Provedor sem rede para testes. Por padrão responde com um JSON mínimo válido para o schema pedido; aceita um `handler` para controlar respostas e simular erros, e guarda as chamadas em `calls`.

## 9. Prompts

`src/prompts/` guarda os prompts versionados (hoje só `v1/pt-BR`). `getPrompt(chave, parâmetros, locale?)` monta o texto e `getToolDefinition(chave)` devolve a tool. Pedir um idioma que não existe lança `PromptLocaleNotAvailableError`. Texto novo de prompt = nova versão, para não mudar silenciosamente o comportamento de projetos já gerados.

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

- **Formato v3 (atual):** app de origem, decisões, premissas, riscos, prioridades e andamento das histórias; ver [formato-do-projeto.md](formato-do-projeto.md). **v2** tinha só documentos e BDD como objetos tipados. **v1** (0.1.x) guardava a string JSON do modelo; o import converte v1 e v2 e dá erro claro se o conteúdo não bater.
- **Seguro por construção:** os campos são copiados um a um (nunca `...state`) e o schema é `strict`. Nada fora do formato, como uma chave de API, entra no arquivo, e campos desconhecidos na importação são rejeitados.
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
| timeout                                                | passou de 10 minutos                                     | não                           |
| `MissingModelError`                                    | sem `model` nas opções nem em `state.model`              | lança                         |
| `PromptNotFoundError`, `PromptLocaleNotAvailableError` | prompt ou idioma inexistente                             | lança                         |
| `InvalidExportError`, `UnsupportedSchemaVersionError`  | importação de arquivo inválido                           | lança                         |

"Repete" refere-se às retentativas do pipeline. Os primeiros erros da lista não lançam para quem chamou `runPipeline`: terminam em `FAILURE` com o motivo em `state.errors`.

## 13. Como estender

**Novo provedor.** Implemente `Provider` (`chat` e `chatWithTool` bastam; `chatWithStructuredOutput` é opcional). Chame `onUsage` quando souber os tokens. Se for compatível com Chat Completions, normalmente basta uma entrada em `CONFIG` e `PROVIDER_URLS` em `providers.ts`.

**Novo perfil de geração.** Escreva um `Generator` (`({ state, step, model, provider, ... }) => Promise<unknown>`) em `usecases/generation/generators/` e escolha-o em `Pipeline.generate`. O retorno ainda precisa passar por `validate`.

**Novo artefato.** Adicione o schema em `schemas.ts`, o prompt em `prompts/`, e o passo em `steps.ts`; o pipeline, o export e o status já tratam o resto.

**Novo modelo local.** Nada a fazer. Ajuste amostragem (`sampling`, `chatSampling`) se o modelo entrar em loop; os valores atuais foram medidos com o `granite4:350m`.

## 14. Testes

`pnpm test` roda tudo sem rede (provedores simulados). Arquivos em `test/`:

| Arquivo                                                  | O que cobre                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `machine.test.ts`                                        | transições de status                                                            |
| `pipeline.test.ts`                                       | ordem, retomada, retentativas, reparo, perfil `compact` (piso sem teto, dedupe) |
| `providers.test.ts`                                      | estratégias, adaptação ao servidor, streaming, recusa e corte                   |
| `usage.test.ts`                                          | contagem de tokens e preservação no export                                      |
| `flow.test.ts`                                           | fluxos completos do D.E.C.K e do Sofia, com export/import v1 e v2               |
| `export.test.ts`                                         | exportação, importação, migração v1 → v2                                        |
| `prompts.test.ts`, `markdown.test.ts`, `package.test.ts` | prompts, Markdown, pacote publicado                                             |

Para verificar tudo: `pnpm test`, `pnpm lint` (oxlint e `tsc --noEmit`) e `pnpm fmt:check`.
