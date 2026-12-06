# @tklsn/generation-core

Pipeline de geração usado pelo **D.E.C.K** (desktop, grátis) e pelo **Sofia** (online, pago):

```
contexto ampliado → requisitos → plano → escopo → arquitetura → épicos → (BDD + histórias de usuário, por épico)
```

O pacote **não** acessa banco, IndexedDB, Electron nem DOM. Ele recebe um provedor de IA, devolve o estado do projeto e avisa cada mudança; quem consome decide onde salvar.

## Como funciona

- **Estado** (`PipelineState`): um objeto simples com os documentos, os épicos (com histórias e BDD), o status de cada artefato e o último erro. O pacote o altera no lugar e chama `onChange(state)` a cada mudança. É onde você persiste.
- **`runPipeline(state, opts)`** roda ou continua: pula o que está em `SUCCESS` e tenta de novo o que falhou. Cada artefato tem 1 + 2 tentativas. Se um documento falhar, o pipeline para (`status = FAILURE`, motivo em `state.errors`). Falha de artefato **não lança**; só erro de uso (ex.: sem modelo).
- **`retryArtifact(state, opts, kind, epicId?)`** refaz um artefato reaproveitando o que veio antes. Refazer um documento apaga os seguintes e os épicos; `userStories` e `bdd` refazem só aquele artefato (num épico ou em todos). Passe outro `provider` para trocar de provedor.
- **Saída estruturada**: todos os passos pedem JSON por `structured_outputs` (OpenAI: `response_format` json_schema estrito; recusa e corte por tokens viram `ModelRefusalError` e `ResponseTruncatedError`), function calling sem chamadas em paralelo (Anthropic, OpenRouter) ou `json_schema` (Ollama e LM Studio). Os documentos ficam guardados como o JSON em texto devolvido pelo modelo.

```ts
import { createProvider, createState, runPipeline, retryArtifact, exportProject, importProject } from "@tklsn/generation-core";

const provider = createProvider({ provider: "openai", apiKey });          // openai | anthropic | openrouter | ollama | lmstudio
const state = createState({ title: "Meu app", prompt: "uma ideia…", language: "pt-BR", provider: "openai", model: "gpt-4o-mini" });

await runPipeline(state, {
  provider,
  contextMode: "accumulated",              // ou "previous" (ver abaixo)
  onChange: (s) => save(s),                // persistência é sua
  onProgress: (kind, partial, epicId) => {}, // texto parcial (streaming)
});

// algo falhou? corrija o provedor/modelo e refaça só o que falhou
await retryArtifact(state, { provider: otherProvider, model: "outro" }, "projectPlan");

const file = exportProject(state);           // JSON versionado (schemaVersion 1)
const copy = importProject(file);            // ids novos; { preserveIds: true } mantém os ids
```

### `contextMode` (D4)
- `accumulated` (padrão, como o D.E.C.K): cada passo recebe o prompt e todos os artefatos anteriores.
- `previous` (como o `sofia-engine` hoje): cada passo recebe só o artefato anterior.

### Idioma
`language` é o idioma de **saída** (`"pt-BR"`, `"en"`, `"en-US"`…), enviado como instrução em cada passo. Os **prompts** da v1 estão só em pt-BR (D6); `getPrompt(key, params, "en-US")` lança `PromptLocaleNotAvailableError` até existir a tradução. Prompts versionados em `src/prompts/v1/`; texto novo = nova versão.

### Provedores
`createProvider` usa o SDK `openai` contra endpoints compatíveis (Anthropic também, pelo endpoint OpenAI-compatível). Para testes, use `MockProvider` (sem rede). A chave nunca é guardada nem exportada.

### Formato de exportação
`exportProject` / `importProject` / `ExportV1Schema` (zod, `strict`). Versão desconhecida → `UnsupportedSchemaVersionError`; arquivo inválido ou com campo extra → `InvalidExportError` com o caminho do campo. O BDD vai como o JSON do modelo (os cenários estão dentro dele).

## Instalação

Pacote privado no GitHub Packages (org `tklsn`), como os outros `@tklsn/*`. No projeto que consome, crie um `.npmrc`:

```
@tklsn:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

e instale com `pnpm add @tklsn/generation-core`. O token precisa de `read:packages`. Para desenvolvimento local lado a lado, use `"@tklsn/generation-core": "link:../generation-core"`.

## Publicação

Igual aos outros pacotes da org: cada push na `main` roda `.github/workflows/main.yaml`, que executa `npm run release` (lint, testes, build e `npm publish`). A versão e o `CHANGELOG.md` saem do [changelogen](https://github.com/unjs/changelogen), a partir de commits no padrão Conventional Commits (`feat:`, `fix:` …).

Antes de abrir o PR de uma nova versão, no próprio branch:

```bash
pnpm changelog   # changelogen --release --no-tag --no-github: sobe a versão, atualiza o CHANGELOG.md e cria o commit chore(release)
```

`pnpm bump` só sobe a versão no `package.json`. Sem subir a versão, a publicação falha por versão repetida.

## Desenvolvimento

```bash
pnpm install
pnpm test     # vitest, sem rede
pnpm lint     # tsc --noEmit
pnpm build    # dist/ (unbuild: ESM + CJS + tipos)
```

Origem do código: portado de `deck/` (`prompts.ts`, `usecases/Starter`, `OpenAICompatibleAdapter`, `partial_json`). Os prompts são idênticos ao export de produção do synomilia (`relatorios/anexos/prompts-producao.json`, no workspace).
