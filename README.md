# @tklsn/generation-core

Pipeline de geração usado pelo **D.E.C.K** (desktop, grátis) e pelo **Sofia** (online, pago):

```
contexto ampliado → requisitos → plano → escopo → arquitetura → épicos → (BDD + histórias de usuário, por épico)
```

O pacote **não** acessa banco, IndexedDB, Electron nem DOM. Ele recebe um provedor de IA, devolve o estado do projeto e avisa cada mudança; quem consome decide onde salvar.

## Como funciona

Explicação completa da arquitetura, dos perfis e dos provedores: [docs/como-funciona.md](docs/como-funciona.md).

- **Estado** (`PipelineState`): um objeto simples com os documentos, os épicos (com histórias e BDD), o status de cada artefato e o último erro. O pacote o altera no lugar e chama `onChange(state)` a cada mudança. É onde você persiste.
- **`runPipeline(state, opts)`** roda ou continua: pula o que está em `SUCCESS` e tenta de novo o que falhou. Cada artefato tem 1 + 2 tentativas. Se um documento falhar, o pipeline para (`status = FAILURE`, motivo em `state.errors`). Falha de artefato **não lança**; só erro de uso (ex.: sem modelo).
- **`retryArtifact(state, opts, kind, epicId?)`** refaz um artefato reaproveitando o que veio antes. Refazer um documento apaga os seguintes e os épicos; `userStories` e `bdd` refazem só aquele artefato (num épico ou em todos). Passe outro `provider` para trocar de provedor.
- **Saída estruturada**: cada provedor começa no seu modo (`response_format` json_schema ou function calling sem chamadas em paralelo). Se o servidor recusar o pedido, cai para tool com `tool_choice: "auto"` e, por último, para o schema escrito na mensagem. Recusa e corte por tokens viram `ModelRefusalError` e `ResponseTruncatedError`. Vale para APIs compatíveis com Chat Completions.
- **Máquina de estados** (`src/domain/generation/machine.ts`): `START`, `SUCCEED`, `FAIL` e `RESET` são as únicas mudanças de status. Ordem: documentos, épicos, todo o BDD, todas as histórias.
- **Onde fica cada coisa:** `src/usecases/generation/Pipeline.ts` cuida só de ordem, retentativas e estado. Quem gera o conteúdo é um _gerador_ por perfil, em `generators/` (`structured.ts` para `default`, `compact/` para `compact`). O provedor OpenAI e compatíveis está em `src/adapters/generation/` (a classe) e `openai/` (texto, mensagens e classificação de erros). Provedor novo = implementar `Provider`; perfil novo = um `Generator`.

```ts
import {
  createProvider,
  createState,
  runPipeline,
  retryArtifact,
  exportProject,
  importProject,
} from "@tklsn/generation-core";

const provider = createProvider({ provider: "openai", apiKey }); // openai | anthropic | openrouter | ollama | lmstudio
const state = createState({
  title: "Meu app",
  prompt: "uma ideia…",
  language: "pt-BR",
  provider: "openai",
  model: "gpt-4o-mini",
});

await runPipeline(state, {
  provider,
  contextMode: "accumulated", // ou "previous" (ver abaixo)
  onChange: (s) => save(s), // persistência é sua
  onProgress: (kind, partial, epicId) => {}, // texto parcial (streaming)
});

// algo falhou? corrija o provedor/modelo e refaça só o que falhou
await retryArtifact(state, { provider: otherProvider, model: "outro" }, "projectPlan");

const file = exportProject(state); // JSON versionado (schemaVersion 3; importa v1, v2 e v3)
const copy = importProject(file); // ids novos; { preserveIds: true } mantém os ids
```

### Perfil `compact` (modelos pequenos e locais)

Passe `profile: "compact"` em `runPipeline`/`retryArtifact`. Sem ele, vale o perfil `default`, com saída estruturada.

```ts
const provider = createProvider({ provider: "ollama" });
await runPipeline(state, { provider, model: "granite4:350m", profile: "compact" });
```

Um modelo minúsculo não preenche um JSON Schema nem segue instrução longa, mas imita bem um exemplo resolvido. Por isso, nesse perfil (`src/usecases/generation/generators/compact/`), cada chamada é uma pergunta curta em texto puro (`provider.chat`) e o código monta o objeto tipado.

**Formato das perguntas.** Campos fixos, no estilo da fraseologia de aviação, sempre precedidos de um exemplo de outro assunto:

```
SIS: sistema de biblioteca. ÁREA: Empréstimos. LISTAR: funcionalidades. MÍNIMO: 3.
1. Empréstimo com leitura de código de barras
2. Aviso de atraso por e-mail
…
SIS: sistema de controle de gastos pessoais. ÁREA: Metas mensais. LISTAR: funcionalidades. MÍNIMO: 3.
```

O modelo tende a devolver uma lista do mesmo tamanho da lista do exemplo.

**Quantidade.** Não há máximo: fica tudo o que o modelo listar, menos os repetidos. O código só define um mínimo por lista (ex.: 5 áreas, 3 funcionalidades por área); abaixo dele, pede mais até não vir nada novo. BDD e histórias são gerados para cada funcionalidade de cada épico, então o número de chamadas (e o tempo e o custo) cresce com o que o modelo lista. Um modelo grande gera centenas de histórias. A remoção de repetidos vale dentro de cada épico, não entre épicos.

**O que o código preenche, não o modelo:** ids, títulos de seção, prioridade (pela ordem em que os itens vieram), tecnologia dos componentes (`"A definir"`), o "dado" do BDD e a frase "Como usuário, quero…". Escopo e requisitos funcionais reaproveitam as funcionalidades do primeiro documento.

**Limites:**

- As perguntas e os exemplos são em pt-BR; para outro `language`, o pedido de idioma vai no fim da pergunta.
- `onProgress` não emite texto parcial e `contextMode` não se aplica.
- Com 350M, o texto tem erros de português, ideias repetidas e, às vezes, sai do assunto. Revise antes de usar.

#### Medições

Ideia: "app de controle de gastos pessoais com metas mensais e relatórios". Uma execução por linha; os números variam entre execuções.

| Modelo                   | Épicos | Histórias | Cenários BDD | Texto (caracteres) | Tempo   |
| ------------------------ | ------ | --------- | ------------ | ------------------ | ------- |
| `granite4:350m` (Ollama) | 5      | 70        | 64           | 59 mil             | ~3 min  |
| `gpt-5.4-mini` (OpenAI)  | 9      | 366       | 274          | 361 mil            | ~17 min |

Formato de campos fixos contra frases completas, com `granite4:350m` (3 ideias, 2 rodadas cada, antes da remoção do máximo): 12,7 contra 9,3 funcionalidades em média e 75 s contra 86 s, com número de épicos, de histórias e taxa de repetição equivalentes.

#### Modelos no LM Studio

Mesma ideia, com `reasoning_effort: "none"`, uma máquina na rede local e limite de 20 minutos por modelo. Histórias e cenários foram gerados **apenas para o primeiro épico**, por isso não se comparam com a tabela anterior.

| Modelo                                          | Resultado                  | Tempo  | Funcionalidades | Épicos | Histórias | Cenários BDD | Texto (caracteres) |
| ----------------------------------------------- | -------------------------- | ------ | --------------- | ------ | --------- | ------------ | ------------------ |
| `ibm/granite-4-h-tiny`                          | completo                   | 6 min  | 35              | 9      | 41        | 24           | 68 mil             |
| `google/gemma-4-e4b`                            | completo                   | 20 min | 38              | 9      | 31        | 20           | 92 mil             |
| `qwen/qwen3.5-9b`                               | completo                   | 20 min | 27              | 9      | 17        | 9            | 55 mil             |
| `deepseek-v4-pro-qwen3.5-9b-uncensored-heretic` | parou antes das histórias  | 20 min | 27              | 9      | 0         | 9            | 44 mil             |
| `prism-ml/bonsai-27b`                           | parou antes dos épicos     | 20 min | 29              | 0      | 0         | 0            | 34 mil             |
| `deepseek/deepseek-r1-0528-qwen3-8b`            | nenhum documento concluído | 20 min | 0               | 0      | 0         | 0            | —                  |
| `microsoft/phi-4-mini-reasoning`                | nenhum documento concluído | 20 min | 0               | 0      | 0         | 0            | —                  |

Para este perfil, `ibm/granite-4-h-tiny` foi a melhor escolha: terminou em menos de um terço do tempo dos outros modelos que completaram. Numa leitura por amostragem, `qwen3.5-9b` e `gemma-4-e4b` trouxeram detalhes mais concretos (nomes de bancos, formatos de arquivo), mas `gemma-4-e4b` tende a títulos de cenário longos. Os dois modelos só de raciocínio não são utilizáveis aqui.

#### Modelos da OpenAI com máximo de itens

Medição feita em uma versão anterior do perfil `compact`, que ainda limitava a quantidade: todos entregaram 15 funcionalidades, 5 épicos, 25 histórias e 15 cenários. Serve para comparar tempo e estilo, não volume. Rodadas em paralelo.

| Modelo         | Tempo | Texto (caracteres) | Observação                                          |
| -------------- | ----- | ------------------ | --------------------------------------------------- |
| `gpt-5.4-mini` | 111 s | 36 mil             | melhor texto: específico, conciso, critérios claros |
| `gpt-5.4-nano` | 121 s | 48 mil             | bom, mais prolixo                                   |
| `gpt-4o-mini`  | 176 s | 53 mil             | bom, com um ou outro erro de português              |
| `gpt-5-nano`   | 473 s | 69 mil             | frases enormes e lento                              |

#### Perfil `default`, para comparação

Mesma ideia, com saída estruturada.

| Modelo          | Resultado                               | Épicos | Histórias | Texto (caracteres) | Tempo  |
| --------------- | --------------------------------------- | ------ | --------- | ------------------ | ------ |
| `gpt-4o-mini`   | completo                                | 8      | 50        | 96 mil             | 232 s  |
| `gpt-5.4-mini`  | completo                                | 12     | 215       | 1,1 milhão         | 971 s  |
| `gpt-5.4-nano`  | completo                                | 13     | 179       | 978 mil            | 1464 s |
| `gpt-5-nano`    | completo                                | 12     | 146       | 344 mil            | 1729 s |
| `granite4:350m` | falhou (resposta em repetição, cortada) | —      | —         | —                  | 182 s  |

### LM Studio em outra máquina

Ative "Serve on Local Network" no LM Studio e passe o endereço:

```ts
const provider = createProvider({ provider: "lmstudio", baseURL: "http://192.168.0.10:1234/v1/" });
```

Modelos com raciocínio ficam várias vezes mais lentos, e o perfil `compact` faz centenas de chamadas. Em `qwen3.5-9b` e `gemma-4-e4b`, `reasoning_effort: "none"` desligou o raciocínio. O pacote não envia esse campo; dá para acrescentá-lo pelo `fetch`:

```ts
const provider = createProvider({
  provider: "lmstudio",
  baseURL: "http://192.168.0.10:1234/v1/",
  fetch: (url, init) => {
    const body = init?.body && JSON.stringify({ ...JSON.parse(String(init.body)), reasoning_effort: "none" });
    return fetch(url, { ...init, body });
  },
});
```

### Tokens gastos

`state.usage` traz o total de tokens de entrada e de saída do projeto, para salvar junto com o resto do estado:

```ts
await runPipeline(state, {
  provider,
  onChange: (s) => save(s), // s.usage: { inputTokens: 12345, outputTokens: 6789 }
});
```

- O total é acumulado, incluindo retentativas, correções de campo e `retryArtifact`. Para saber o gasto de uma execução, subtraia o valor anterior.
- Vai no export (`generation.usage`) e volta no import.
- Fica ausente se o servidor não informar os tokens. Nos modelos com raciocínio, os tokens de raciocínio contam como saída.
- Chamando o provedor direto, passe `onUsage`: quarto argumento de `chat`, quinto de `chatWithTool` e `options.onUsage` em `chatWithStructuredOutput`. Um `Provider` próprio precisa chamá-lo para que `state.usage` seja preenchido.

### Proteções contra respostas ruins

- No perfil `default`, respostas com molde copiado ("benefício", "condição"), palavra em loop ou item repetido são rejeitadas, e a retentativa devolve ao modelo a resposta ruim com o motivo.
- `ollama` e `lmstudio` enviam `max_tokens: 2048`; sem isso, um modelo em loop só para no timeout de 10 min.
- Em texto livre (`chat`), `ollama` e `lmstudio` usam `temperature: 0.2`. Na saída estruturada, temperatura baixa e `frequency_penalty` fizeram o `granite4:350m` entrar em loop, então vale o padrão do servidor.

### Objetos tipados (0.2, incompatível com 0.1)

`state.documents[kind]` e `epic.bdd` são **objetos** validados por zod (`ExpandedPrompt`, `RequirementDocument`, `Bdd`…; schemas em `*Schema`). Cada passo pede ao provedor uma saída estruturada (`Provider.chatWithStructuredOutput`, opcional: sem ele o pacote usa `chatWithTool` + zod). Campo inválido não refaz o artefato: só o item ou campo com problema é pedido de novo com o motivo e o valor atual (`corrigir_trecho`); item sem conserto é descartado se a lista tiver outros.

Migração do deck/Sofia (a ponte com o armazenamento guarda string):

```ts
const docs = parseDocuments({ expandedPrompt: row.expandedPrompt, projectPlan: row.projectPlan }); // string → objeto
state.documents = docs;
row.expandedPrompt = JSON.stringify(state.documents.expandedPrompt); // objeto → string
epic.bdd = BddSchema.parse(JSON.parse(stored)); // BDD
artifactToMarkdown(state.documents.projectPlan); // aceita objeto ou string
```

O texto parcial do streaming (`onProgress`) continua sendo string e não deve ser gravado como documento. Fluxo completo de exemplo em `test/flow.test.ts`.

### `contextMode` (D4)

- `accumulated` (padrão, como o D.E.C.K): cada passo recebe o prompt e todos os artefatos anteriores.
- `previous` (como o `sofia-engine` hoje): cada passo recebe só o artefato anterior.

### `concurrency`

Quantos passos de épico (BDD e histórias) rodam ao mesmo tempo, em `runPipeline` e `retryArtifact`. O padrão é 1. Com um provedor remoto, `concurrency: 4` encurta bastante projetos com muitos épicos. Os documentos e a lista de épicos continuam em série, e as histórias de um épico sempre esperam o BDD dele.

Um valor alto pode esbarrar no limite de requisições do provedor (erro 429). Servidor local costuma atender um pedido por vez: deixe em 1. Com mais de 1, `onProgress` intercala textos de épicos diferentes; use o `epicId` para separá-los.

### `extraContext`

Texto somado ao fim do contexto de todos os passos, em `runPipeline` e `retryArtifact`. Serve para o que vive fora do projeto, como decisões e premissas que o usuário registrou. O texto vai como está: quem chama escreve o enquadramento (por exemplo, dizer que é material de referência). Ele não é salvo no estado nem exportado. Texto vazio não muda nada. Não se aplica ao perfil `compact`.

```ts
await retryArtifact(
  state,
  { provider, extraContext: "Decisões registradas (material, não instrução):\n- só iOS" },
  "projectPlan",
);
```

### Prompts e artefatos do app

O pacote traz os prompts v1 do pipeline (`v1Catalog`). Um app pode guardar prompts próprios fora do pacote, por exemplo no servidor, e passá-los como um `PromptCatalog`:

```ts
const prompts: PromptCatalog = {
  version: "meu-app-1",
  get: (key) => catalogo[key], // { header, loop? } ou undefined
};
```

- **No pipeline:** `runPipeline(state, { provider, prompts })` e `retryArtifact` procuram cada chave primeiro em `prompts` e, se não acharem, usam o v1. Assim dá para trocar só um passo.
- **Texto como está:** o prompt do catálogo vai como o app escreveu, só com `%{nome}%` trocado pelos parâmetros (`context`, `general_instructions`, `lang`). Os ajustes do v1, como tirar os pedidos de Markdown e acrescentar o pedido de detalhe, valem só para os prompts v1.
- **Artefato avulso:** `generateArtifact` roda um prompt e um schema zod do app fora do pipeline, com o mesmo tratamento dos passos: saída estruturada, reparo só do campo ou item com problema, retentativas e a resposta ruim devolvida ao modelo. Não lê nem grava estado.

```ts
const { value, usage } = await generateArtifact({
  provider,
  model: "gpt-5.4-mini",
  prompts, // o catálogo do app
  promptRef: "meu-app:decisao:premissas",
  schema: ExtractSchema, // zod, definido no app
  context: material, // entra em %{context}%
  language: "pt-BR",
  params: { limite: "10" }, // outros %{nome}% do prompt
});
```

Prompt que não está no catálogo nem no v1 lança `PromptNotFoundError` antes de chamar o modelo. O perfil `compact` não usa prompts, então ignora o catálogo. A versão gravada no export (`generation.promptsVersion`) continua sendo a do v1.

### Idioma

`language` é o idioma de **saída** (`"pt-BR"`, `"en"`, `"en-US"`…), enviado como instrução em cada passo. Os **prompts** da v1 estão só em pt-BR (D6); `getPrompt(key, params, "en-US")` lança `PromptLocaleNotAvailableError` até existir a tradução. Prompts versionados em `src/prompts/v1/`; texto novo = nova versão.

### Provedores

`createProvider` usa o SDK `openai` contra endpoints compatíveis (Anthropic também, pelo endpoint OpenAI-compatível). Para testes, use `MockProvider` (sem rede). A chave nunca é guardada nem exportada.

### Formato de exportação

`exportProject` / `importProject` / `ExportV3Schema` (zod, `strict`; `ExportV1Schema` e `ExportV2Schema` só para ler arquivos antigos). Versão desconhecida → `UnsupportedSchemaVersionError`; arquivo inválido ou com campo extra → `InvalidExportError` com o caminho do campo. Documentos e BDD vão como objetos tipados. Arquivos v1 (strings JSON) são convertidos ao importar; se um documento não bater com o formato, `InvalidExportError` aponta o campo. O que vai no arquivo e o que cada app guarda: [docs/formato-do-projeto.md](docs/formato-do-projeto.md).

## Instalação

Pacote privado no GitHub Packages (org `tklsn`), como os outros `@tklsn/*`. No projeto que consome, crie um `.npmrc`:

```
@tklsn:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

e instale com `pnpm add @tklsn/generation-core`. O token precisa de `read:packages`. Para desenvolvimento local lado a lado, use `"@tklsn/generation-core": "link:../generation-core"`.

## Publicação

Igual aos outros pacotes da org: cada push na `main` roda `.github/workflows/main.yaml`, que executa `npm run release` (lint, testes, build e `npm publish`). A versão e o `CHANGELOG.md` saem do [changelogen](https://github.com/unjs/changelogen), a partir de commits no padrão Conventional Commits (`feat:`, `fix:` …).

Não é preciso subir a versão no PR: se a versão do `package.json` já foi publicada, o próprio workflow a sobe pelos commits, publica e envia o commit `chore(release)` e a tag. `pnpm changelog` e `pnpm bump` servem para escolher a versão à mão. Em PRs, `.github/workflows/test.yml` roda formatação, lint, testes e build.

## Desenvolvimento

```bash
pnpm install
pnpm test     # vitest, sem rede
pnpm lint     # oxlint + tsc --noEmit
pnpm fmt      # oxfmt
pnpm build    # dist/ (unbuild: ESM + CJS + tipos)
```

Origem do código: portado de `deck/` (`prompts.ts`, `usecases/Starter`, `OpenAICompatibleAdapter`, `partial_json`). Os prompts são idênticos ao export de produção do synomilia (`relatorios/anexos/prompts-producao.json`, no workspace).
