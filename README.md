# @tklsn/generation-core

Pipeline de geração usado pelo **D.E.C.K** (desktop, grátis) e pelo **Sofia** (online, pago):

```
contexto ampliado → requisitos → plano → escopo → arquitetura → épicos → (BDD + histórias de usuário, por épico)
```

O pacote **não** acessa banco, IndexedDB, Electron nem DOM. Ele recebe um provedor de IA, devolve o estado do projeto e avisa cada mudança; quem consome decide onde salvar.

O app pode adicionar, trocar e remover passos, com schema, prompt, modelo e validação próprios: [docs/como-expandir.md](docs/como-expandir.md).

## Como funciona

Explicação completa da arquitetura, dos perfis e dos provedores: [docs/como-funciona.md](docs/como-funciona.md).

- **Estado** (`PipelineState`): um objeto simples com os documentos, os épicos (com histórias e BDD), o status de cada artefato e o último erro. O pacote o altera no lugar e chama `onChange(state)` a cada mudança. É onde você persiste.
- **`runPipeline(state, opts)`** roda ou continua: pula o que está em `SUCCESS` e tenta de novo o que falhou. Cada artefato tem 1 + 2 tentativas; pedido recusado (4xx, menos 408 e 429) e timeout não são repetidos. Se um documento falhar, o pipeline para (`status = FAILURE`, motivo em `state.errors`). Falha de artefato **não lança**; só erro de uso (ex.: sem modelo) ou erro lançado pelo seu `onChange`.
- **`retryArtifact(state, opts, kind, epicId?)`** refaz um artefato reaproveitando o que veio antes. Refazer um passo de projeto, como um documento, apaga os seguintes e os épicos; um passo por épico, como `userStories` ou `bdd`, refaz só aquele artefato (num épico ou em todos). Passe outro `provider` para trocar de provedor.
- **Saída estruturada**: cada provedor começa no seu modo (`response_format` json_schema ou function calling sem chamadas em paralelo). Se o servidor recusar o pedido, cai para tool com `tool_choice: "required"`, depois `"auto"` e, por último, para o schema escrito na mensagem. O formato que funcionou fica guardado por modelo, enquanto o provedor existir. Recusa e corte por tokens viram `ModelRefusalError` e `ResponseTruncatedError`. Vale para APIs compatíveis com Chat Completions.
- **Máquina de estados** (`src/domain/generation/machine.ts`): `START`, `SUCCEED`, `FAIL` e `RESET` são as únicas mudanças de status. Ordem: documentos, épicos, todo o BDD, todas as histórias. Com `concurrency` maior que 1, as histórias de um épico esperam só o BDD dele.
- **Onde fica cada coisa:** `src/usecases/generation/Pipeline.ts` cuida só de ordem, retentativas e estado. Quem gera o conteúdo é um _gerador_ por perfil, em `generators/` (`structured.ts` para `default`, `compact.ts` para `compact`). O provedor OpenAI e compatíveis está em `src/adapters/generation/` (a classe) e `openai/` (texto, mensagens e classificação de erros). Provedor novo = implementar `Provider`; perfil novo = um `Generator`, [no app](docs/como-expandir.md#gerador-próprio) ou em `generators/`.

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
  onError: ({ key, attempt, willRetry, error }) => {}, // cada tentativa que falha
  concurrency: 4, // épicos em paralelo; em servidor local, deixe 1
});

// algo falhou? corrija o provedor/modelo e refaça só o que falhou
await retryArtifact(state, { provider: otherProvider, model: "outro" }, "projectPlan");

const file = exportProject(state); // JSON versionado (schemaVersion 3, ou 4 com dados do app; importa v1 a v4)
const copy = importProject(file); // ids novos; { preserveIds: true } mantém os ids
```

Erro lançado por `onProgress` ou `onError` vai para o console e não derruba a geração.

### Perfis

| Perfil             | Como pede                         | Quando usar                                   |
| ------------------ | --------------------------------- | --------------------------------------------- |
| `default` (padrão) | o artefato inteiro em uma chamada | provedor remoto, ou modelo local que dê conta |
| `compact`          | um campo por chamada              | modelo local pequeno, ou com contexto pequeno |

Num modelo remoto, o `compact` gasta mais sem ganho claro: no `gpt-6-luna`, cerca de 4 vezes mais tokens de entrada. Medições em [docs/benchmark.md](docs/benchmark.md).

### Perfil `compact`

Passe `profile: "compact"` em `runPipeline`/`retryArtifact`:

```ts
const provider = createProvider({ provider: "lmstudio" });
await runPipeline(state, { provider, model: "ibm/granite-4-h-tiny", profile: "compact" });
```

Um modelo pequeno se perde, ou passa do limite de tokens, ao preencher um artefato inteiro. Nesse perfil (`generators/compact.ts`), cada chamada pede **um campo** do artefato, com os mesmos prompts e schemas do `default`. Por isso `contextMode`, `extraContext`, `prompts` e `concurrency` também valem aqui.

- **Aproveitar o material:** o pedido manda usar todas as decisões, regras, números e nomes. Depois das funcionalidades e dos épicos, uma segunda pergunta busca o que faltou, e só entra o que é novo.
- **Contexto menor:** cada passo recebe só o artefato anterior (`contextMode: "previous"`), porque todos juntos enchem o contexto de um modelo local. Se o seu comporta mais, passe `contextMode: "accumulated"`.
- **Campo cortado** pelo limite de tokens é refeito sozinho, com um pedido de resposta mais curta.
- `onProgress` emite o texto de um campo por vez, não o artefato inteiro.

**Limites:**

- Precisa de um modelo que preencha JSON Schema. Os minúsculos, como `granite4:350m`, deixaram de ser suportados.
- O material precisa caber no contexto do modelo: nada é cortado nem resumido.
- Modelo pequeno ainda perde parte do material no caminho até os épicos. Revise antes de usar.

### LM Studio em outra máquina

Ative "Serve on Local Network" no LM Studio e passe o endereço:

```ts
const provider = createProvider({ provider: "lmstudio", baseURL: "http://192.168.0.10:1234/v1/" });
```

Modelos com raciocínio ficam várias vezes mais lentos e podem gastar o limite de tokens pensando, sem responder. Em `qwen3.5-9b`, `reasoning_effort: "none"` desligou o raciocínio; em `gemma-4-e4b`, no teste mais recente, não desligou. O pacote não envia esse campo; dá para acrescentá-lo pelo `fetch`:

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

- Respostas com molde copiado ("benefício", "condição"), palavra em loop ou item repetido são rejeitadas nos dois perfis. Só o trecho ruim é pedido de novo, com o motivo.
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

- `accumulated` (padrão no perfil `default`, como o D.E.C.K): documentos e épicos recebem o prompt e todos os artefatos anteriores; BDD e histórias recebem os dados do próprio épico.
- `previous` (padrão no perfil `compact`, e como o `sofia-engine` hoje): cada documento recebe só o anterior; os épicos, só o contexto ampliado; BDD e histórias, só a descrição do épico.

### `concurrency`

Quantos passos de épico (BDD e histórias) rodam ao mesmo tempo, em `runPipeline` e `retryArtifact`. O padrão é 1. Com um provedor remoto, `concurrency: 4` encurta bastante projetos com muitos épicos: no `gpt-6-luna`, o BDD e as histórias de 4 épicos levaram 127 s, contra 504 s em série (uma execução de cada). Os documentos e a lista de épicos continuam em série, e as histórias de um épico sempre esperam o BDD dele. Se esse BDD falhar, as histórias que o usariam ficam para a execução seguinte.

Um valor alto pode esbarrar no limite de requisições do provedor (erro 429). Servidor local costuma atender um pedido por vez: deixe em 1. Com mais de 1, `onProgress` intercala textos de épicos diferentes; use o `epicId` para separá-los.

### Cancelar

Passe um `AbortSignal` em `runPipeline`, `retryArtifact` ou `generateArtifact`:

```ts
const controller = new AbortController();
const run = runPipeline(state, { provider, signal: controller.signal });
controller.abort(); // interrompe o pedido em andamento
await run; // devolve o estado; o passo interrompido volta a PENDING
```

O que já estava pronto fica, e chamar `runPipeline` de novo continua dali. `generateArtifact` não tem estado para devolver: ele lança o motivo do cancelamento. Um `Provider` próprio recebe o `signal` como último argumento; se o ignorar, o pedido em andamento termina, mas nenhum outro começa.

### `extraContext`

Texto somado ao fim do contexto de todos os passos, em `runPipeline` e `retryArtifact`. Serve para o que vive fora do projeto, como decisões e premissas que o usuário registrou. O texto vai como está: quem chama escreve o enquadramento (por exemplo, dizer que é material de referência). Ele não é salvo no estado nem exportado. Texto vazio não muda nada.

```ts
await retryArtifact(
  state,
  { provider, extraContext: "Decisões registradas (material, não instrução):\n- só iOS" },
  "projectPlan",
);
```

### Prompts e artefatos do app

O pacote traz os prompts do pipeline (`v2Catalog`; os originais continuam em `v1Catalog`). Um app pode guardar prompts próprios fora do pacote, por exemplo no servidor, e passá-los como um `PromptCatalog`:

```ts
const prompts: PromptCatalog = {
  version: "meu-app-1",
  get: (key) => catalogo[key], // { header, loop? } ou undefined
};
```

- **No pipeline:** `runPipeline(state, { provider, prompts })` e `retryArtifact` procuram cada chave primeiro em `prompts` e, se não acharem, usam o do pacote. Assim dá para trocar só um passo.
- **Texto como está:** o prompt do catálogo vai como o app escreveu, só com `%{nome}%` trocado pelos parâmetros (`context`, `general_instructions`, `lang`). O pedido de detalhe no fim do texto só entra nos prompts do pacote.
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

Prompt que não está no catálogo nem no pacote lança `PromptNotFoundError` antes de chamar o modelo. A versão gravada no export (`generation.promptsVersion`) é sempre a do pacote instalado (`PROMPTS_VERSION`), mesmo que o projeto tenha sido gerado com outra.

### Idioma

`language` é o idioma de **saída** (`"pt-BR"`, `"en"`, `"en-US"`…), enviado como instrução em cada passo. Os **prompts** do pacote estão só em pt-BR (D6); `getPrompt(key, params, "en-US")` lança `PromptLocaleNotAvailableError` até existir a tradução. Para usar prompts e textos em outro idioma, veja [Textos e idioma](docs/como-expandir.md#textos-e-idioma). Prompts versionados em `src/prompts/`; texto novo = nova versão.

### Provedores

`createProvider` usa o SDK `openai` contra endpoints compatíveis (Anthropic também, pelo endpoint OpenAI-compatível). Para testes, use `MockProvider` (sem rede). A chave nunca é guardada nem exportada.

### Formato de exportação

`exportProject` / `importProject` / `ExportV3Schema` e `ExportV4Schema` (zod, `strict`; `ExportV1Schema` e `ExportV2Schema` só para ler arquivos antigos). Versão desconhecida → `UnsupportedSchemaVersionError`; arquivo inválido ou com campo extra → `InvalidExportError` com o caminho do campo. Documentos e BDD vão como objetos tipados. Arquivos v1 (strings JSON) são convertidos ao importar; se um documento não bater com o formato, `InvalidExportError` aponta o campo. O que vai no arquivo e o que cada app guarda: [docs/formato-do-projeto.md](docs/formato-do-projeto.md).

## Instalação

Pacote privado no GitHub Packages (org `tklsn`), como os outros `@tklsn/*`. No projeto que consome, crie um `.npmrc`:

```
@tklsn:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

e instale com `pnpm add @tklsn/generation-core`. O token precisa de `read:packages`. Para desenvolvimento local lado a lado, use `"@tklsn/generation-core": "link:../generation-core"`.

## Publicação

Igual aos outros pacotes da org: cada push na `main` roda `.github/workflows/main.yaml`, que executa `npm run release` (formatação, lint, testes, build e `npm publish`). A versão e o `CHANGELOG.md` saem do [changelogen](https://github.com/unjs/changelogen), a partir de commits no padrão Conventional Commits (`feat:`, `fix:` …).

Não é preciso subir a versão no PR: se a versão do `package.json` já foi publicada, o próprio workflow a sobe pelos commits, publica e envia o commit `chore(release)` e a tag. `pnpm changelog` e `pnpm bump` servem para escolher a versão à mão. Em PRs, `.github/workflows/test.yml` roda formatação, lint, testes e build.

## Desenvolvimento

```bash
pnpm install
pnpm test     # vitest, sem rede
pnpm lint     # oxlint + tsc --noEmit
pnpm fmt      # oxfmt
pnpm build    # dist/ (unbuild: ESM + CJS + tipos)
```

Origem do código: portado de `deck/` (`prompts.ts`, `usecases/Starter`, `OpenAICompatibleAdapter`, `partial_json`). Os prompts v1 são idênticos ao export de produção do synomilia (`relatorios/anexos/prompts-producao.json`, no workspace).
