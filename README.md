# @tklsn/generation-core

Biblioteca TypeScript que transforma uma ideia em texto ("app de controle de gastos pessoais") em um projeto de software documentado, com o modelo de linguagem que você escolher:

```
contexto ampliado → requisitos → plano → escopo → arquitetura → épicos → (BDD + histórias de usuário, por épico)
```

Serve para quem está fazendo um app, um site ou um script que gera esse tipo de documentação e não quer escrever do zero os prompts, a validação e as retentativas.

- **Você recebe objetos, não texto solto.** Cada resposta é validada por um schema [zod](https://zod.dev). Se um trecho vem ruim, só ele é pedido de novo, com o motivo.
- **Dá para parar e continuar.** O que já foi gerado fica; o que falhou pode ser refeito, até com outro provedor.
- **Provedor à sua escolha.** OpenAI, Anthropic, OpenRouter, Ollama e LM Studio, ou um seu. Há um perfil para modelos locais pequenos.
- **Os passos são seus.** O app pode adicionar, trocar e remover passos, com schema, prompt, modelo e validação próprios: [docs/como-expandir.md](docs/como-expandir.md).
- **Não escolhe onde salvar.** O pacote não acessa banco, IndexedDB, Electron nem DOM. Ele altera o estado do projeto e avisa cada mudança; você decide onde guardar.

O resultado é um rascunho feito por um modelo: revise antes de usar. O pacote é mantido pela TKLSN (The Koala Solution) e usado nos apps D.E.C.K e Sofia.

## In English

A TypeScript library that turns a short product idea into structured software project documents: expanded brief, requirements, plan, scope, architecture, epics, BDD scenarios and user stories. It works with OpenAI, Anthropic, OpenRouter, Ollama and LM Studio, validates every answer with zod, and can resume or retry a single step. Storage is up to you.

The package is published to GitHub Packages, which asks for a token even for public packages: see [how to set it up](#instalação).

Requires Node.js 20 or later. See the [minimal example](#exemplo-mínimo); set `language: "en"` to ask for output in English.

**The docs, the built-in prompts and the error messages are in Brazilian Portuguese (pt-BR).** You can [supply your own prompts](docs/como-expandir.md#textos-e-idioma) in another language.

## Instalação

O pacote fica no GitHub Packages, que pede um token até para pacotes públicos.

1. Crie um [token clássico do GitHub](https://github.com/settings/tokens) com a permissão `read:packages` e guarde-o na variável de ambiente `GITHUB_TOKEN`.
2. No projeto que vai usar o pacote, crie um `.npmrc`:

   ```
   @tklsn:registry=https://npm.pkg.github.com
   //npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
   ```

3. Instale:

   ```bash
   pnpm add @tklsn/generation-core
   ```

Não escreva o token direto no `.npmrc`. Precisa de Node.js 20 ou mais novo. O pacote vem em ESM e CommonJS, com os tipos incluídos.

## Exemplo mínimo

```ts
import { artifactToMarkdown, createProvider, createState, runPipeline } from "@tklsn/generation-core";

const provider = createProvider({ provider: "openai", apiKey: process.env.OPENAI_API_KEY });
const state = createState({ title: "Meu app", prompt: "controle de gastos pessoais", model: "gpt-4o-mini" });

await runPipeline(state, { provider });

console.log(state.errors); // vazio se tudo deu certo
if (state.documents.projectPlan) console.log(artifactToMarkdown(state.documents.projectPlan));
console.log(state.epics.map((epic) => epic.name));
```

Um projeto faz várias chamadas ao modelo: 6, mais 2 por épico, sem contar correções. Os tempos medidos estão em [docs/benchmark.md](docs/benchmark.md).

## Como funciona

- **Estado** (`PipelineState`): um objeto simples com os documentos, os épicos (com histórias e BDD), o status de cada artefato e o último erro. O pacote o altera no lugar e chama `onChange(state)` a cada mudança. É onde você persiste.
- **`runPipeline(state, opts)`** roda ou continua: pula o que está em `SUCCESS` e tenta de novo o que falhou. Falha de artefato não lança exceção: o motivo fica em `state.errors`.
- **`retryArtifact(state, opts, kind, epicId?)`** refaz um artefato reaproveitando o que veio antes. Um passo de projeto, como um documento, apaga também os seguintes e os épicos; um passo por épico, como `bdd`, refaz só ele mesmo. Passe outro `provider` para trocar de provedor.

Por onde cada chamada passa: [docs/howtowork.md](docs/howtowork.md). Arquitetura, decisões, provedores e erros: [docs/como-funciona.md](docs/como-funciona.md).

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
  concurrency: 4, // passos de épico em paralelo; em servidor local, deixe 1
});

// algo falhou? corrija o provedor/modelo e refaça só o que falhou
await retryArtifact(state, { provider: otherProvider, model: "outro" }, "projectPlan");

const file = exportProject(state); // JSON versionado (schemaVersion 3, ou 4 com dados do app; importa v1 a v4)
const copy = importProject(file); // ids novos; { preserveIds: true } mantém os ids
```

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

- O total chega junto do `onChange` seguinte e é acumulado, incluindo retentativas, correções de campo e `retryArtifact`. Para saber o gasto de uma execução, subtraia o valor anterior.
- Vai no export (`generation.usage`) e volta no import.
- Fica ausente se o servidor não informar os tokens. Nos modelos com raciocínio, os tokens de raciocínio contam como saída.
- Chamando o provedor direto, passe `onUsage`: quarto argumento de `chat`, quinto de `chatWithTool` e `options.onUsage` em `chatWithStructuredOutput`. Um `Provider` próprio precisa chamá-lo para que `state.usage` seja preenchido.

### Proteções contra respostas ruins

Nos dois perfis, respostas com molde copiado ("benefício", "condição") ou palavra em loop são rejeitadas. Só o trecho ruim é pedido de novo, com o motivo. Um texto repetido três vezes ou mais numa lista perde as cópias, sem nova pergunta ao modelo. Só é rejeitada a lista feita de um texto só. O reparo está em [howtowork.md](docs/howtowork.md#repair), e os limites de amostragem dos servidores locais, em [como-funciona.md](docs/como-funciona.md#provedores).

### Objetos tipados

`state.documents[kind]` e `epic.bdd` são **objetos** validados por zod (`ExpandedPrompt`, `RequirementDocument`, `Bdd`…; schemas em `*Schema`). Na versão 0.1 eram strings JSON. Se o seu banco guarda texto, converta na leitura e na gravação:

```ts
const docs = parseDocuments({ expandedPrompt: row.expandedPrompt, projectPlan: row.projectPlan }); // string → objeto
state.documents = docs;
row.expandedPrompt = JSON.stringify(state.documents.expandedPrompt); // objeto → string
epic.bdd = BddSchema.parse(JSON.parse(stored)); // BDD
artifactToMarkdown(state.documents.projectPlan); // aceita objeto ou string
```

O texto parcial do streaming (`onProgress`) continua sendo string e não deve ser gravado como documento. Há um fluxo completo, com um banco simulado que guarda strings, em [test/flow.test.ts](test/flow.test.ts).

### `contextMode`

Quanto do que já foi gerado entra no contexto de cada passo:

- `accumulated` (padrão no perfil `default`): documentos e épicos recebem o prompt e todos os artefatos anteriores. BDD e histórias recebem a descrição e as funcionalidades do épico, e as histórias recebem também o BDD.
- `previous` (padrão no perfil `compact`): cada documento recebe só o anterior; os épicos, só o contexto ampliado; BDD e histórias, só a descrição do épico. Gasta menos tokens.

### `concurrency`

Quantos passos de épico (BDD e histórias) rodam ao mesmo tempo, em `runPipeline` e `retryArtifact`. O padrão é 1. Com um provedor remoto, `concurrency: 4` encurta bastante projetos com muitos épicos: no `gpt-6-luna`, o BDD e as histórias de 4 épicos levaram 127 s, contra 504 s em série (uma execução de cada). Os documentos e a lista de épicos continuam em série, e as histórias de um épico sempre esperam o BDD dele. Se esse BDD falhar, as histórias que o usariam ficam para a execução seguinte.

Um valor alto pode esbarrar no limite de requisições do provedor (erro 429). Servidor local costuma atender um pedido por vez: deixe em 1. Com mais de 1, `onProgress` intercala textos de épicos diferentes; use o `epicId` para separá-los.

### Retentativas

- `runPipeline`, `retryArtifact` e `generateArtifact`: `maxRetries` é o número de tentativas além da primeira (padrão: 2). `retryDelayMs` é a base da espera, multiplicada pelo número da tentativa (padrão: 1500).
- `createProvider`: `retryDelayMs` é a espera antes da única repetição de uma falha de rede, 429 ou 502 em diante (padrão: 2000). Se o servidor pedir mais tempo, até 60 s, vale o pedido dele. Não há `maxRetries` no provedor.

Quais erros são repetidos: [tabela de erros](docs/como-funciona.md#erros).

### Cancelar

Passe um `AbortSignal` em `runPipeline`, `retryArtifact` ou `generateArtifact`:

```ts
const controller = new AbortController();
const run = runPipeline(state, { provider, signal: controller.signal });
controller.abort(); // interrompe o pedido em andamento
await run; // devolve o estado; o passo interrompido volta a PENDING
```

O que já estava pronto fica, e chamar `runPipeline` de novo continua dali. `generateArtifact` não tem estado para devolver: ele lança o motivo do cancelamento.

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

- **No pipeline:** `runPipeline(state, { provider, prompts })` e `retryArtifact` procuram cada chave primeiro em `prompts` e, se não acharem, usam o do pacote. Assim dá para trocar só um passo. A ordem completa e os parâmetros estão em [Prompts](docs/como-expandir.md#prompts).
- **Artefato avulso:** `generateArtifact` roda um prompt e um schema zod do app fora do pipeline. Ver [geração avulsa](docs/como-expandir.md#geração-avulsa).

A versão gravada no export (`generation.promptsVersion`) é sempre a do pacote instalado (`PROMPTS_VERSION`), mesmo que o projeto tenha sido gerado com outra.

### Idioma

`language` é o idioma de **saída** (`"pt-BR"`, `"en"`, `"en-US"`…), enviado como instrução em cada passo. Os **prompts** do pacote estão só em pt-BR. Para usar prompts e textos em outro idioma, veja [Textos e idioma](docs/como-expandir.md#textos-e-idioma).

### Provedores

`createProvider` usa o SDK `openai` contra endpoints compatíveis (Anthropic também, pelo endpoint OpenAI-compatível). Para testes, use `MockProvider` (sem rede). A chave nunca é gravada no estado nem exportada. No navegador o pacote também funciona, se o provedor aceitar chamadas de lá, mas a chave fica visível para quem usa a página. URLs e modos: [tabela de provedores](docs/como-funciona.md#provedores).

### Exportação

`exportProject` gera o JSON do projeto e `importProject` o lê de volta, de qualquer versão (v1 a v4). `artifactToMarkdown` converte um artefato em Markdown legível. O que vai no arquivo, os schemas e os erros: [docs/formato-do-projeto.md](docs/formato-do-projeto.md).

### Outros utilitários

| Exportado           | Para que serve                                                                |
| ------------------- | ----------------------------------------------------------------------------- |
| `FIELD_LABELS`      | títulos dos campos usados por `artifactToMarkdown`                            |
| `DOCUMENT_KINDS`    | os `kind` dos cinco documentos, na ordem                                      |
| `STORY_PRIORITIES`  | prioridades de uma história: `must`, `should`, `could`, `wont`                |
| `STORY_PROGRESS`    | andamentos de uma história: `PENDING`, `DOING`, `DONE`                        |
| `parseStructured`   | lê o JSON de uma resposta e valida com um schema zod; lança se não servir     |
| `toolFor`           | monta a definição de tool (JSON Schema) a partir de um schema zod             |
| `toStrictSchema`    | ajusta o schema de uma tool ao modo estrito da OpenAI                         |
| `exampleFromSchema` | gera um valor de exemplo a partir de um JSON Schema                           |
| `OutputIssue`       | tipo de um problema (`path` e `message`), o que o `check` de um passo devolve |

## Desenvolvimento e contribuição

```bash
pnpm install
pnpm test     # vitest, sem rede
```

A versão do Node para desenvolver, os outros comandos, o padrão de commits e a publicação de versões estão em [CONTRIBUTING.md](CONTRIBUTING.md). Para entender o código antes de mexer, comece por [docs/como-funciona.md](docs/como-funciona.md).

Achou uma falha de segurança? Não abra uma issue: siga o [SECURITY.md](SECURITY.md).

O código nasceu dentro do D.E.C.K e foi separado neste pacote. As chaves dos prompts começam com `sofia:starter:` por motivo histórico e fazem parte da API pública.

## Licença

[MIT](LICENSE).
