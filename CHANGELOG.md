# Changelog


## v0.5.6

[compare changes](https://github.com/tklsn/generation-core/compare/v0.5.5...v0.5.6)

### 🤖 CI

- Publica por tag, criada com `pnpm release` ([b4b3307](https://github.com/tklsn/generation-core/commit/b4b3307))
- Cria a release no GitHub, marcada como Latest ([00073fd](https://github.com/tklsn/generation-core/commit/00073fd))

### ❤️ Contributors

- Sidney Alex

## v0.5.5

[compare changes](https://github.com/tklsn/generation-core/compare/v0.5.4...v0.5.5)

### 🚀 Enhancements

- **provider:** O app define os cabeçalhos em `defaultHeaders` ([b6e2909](https://github.com/tklsn/generation-core/commit/b6e2909))

### 🩹 Fixes

- Tipos corretos para `require`, licença MIT e metadados públicos ([4031c2f](https://github.com/tklsn/generation-core/commit/4031c2f))

### 💅 Refactors

- Tira referências a projetos aposentados e códigos internos ([a568504](https://github.com/tklsn/generation-core/commit/a568504))

### 📖 Documentation

- README para quem é de fora e guias de contribuição e segurança ([b4addb5](https://github.com/tklsn/generation-core/commit/b4addb5))

### 🤖 CI

- Permissões mínimas e gitleaks nos PRs ([b155867](https://github.com/tklsn/generation-core/commit/b155867))

### ❤️ Contributors

- Sidney Alex

## v0.5.4

[compare changes](https://github.com/tklsn/generation-core/compare/v0.5.3...v0.5.4)

### 🚀 Enhancements

- O app pode adicionar, trocar e remover passos ([c2af0f4](https://github.com/tklsn/generation-core/commit/c2af0f4))
- **export:** Formato v4 para projetos com passos do app ([0a13218](https://github.com/tklsn/generation-core/commit/0a13218))
- Regras de validação e geradores do app ([0da267a](https://github.com/tklsn/generation-core/commit/0da267a))
- Textos internos e idioma dos prompts configuráveis ([a514c45](https://github.com/tklsn/generation-core/commit/a514c45))

### 🩹 Fixes

- Corrige falhas encontradas na revisão da expansão ([44b8512](https://github.com/tklsn/generation-core/commit/44b8512))

### 💅 Refactors

- Tipos e textos que os apps vão poder expandir ([663779b](https://github.com/tklsn/generation-core/commit/663779b))
- Os passos do pipeline viram dados ([d904798](https://github.com/tklsn/generation-core/commit/d904798))
- **provider:** Passa as opções de resposta em um objeto só ([1f4e0d7](https://github.com/tklsn/generation-core/commit/1f4e0d7))
- A lista conferida pelo compact vem do passo ([d7f4980](https://github.com/tklsn/generation-core/commit/d7f4980))
- Pipeline e geração avulsa usam a mesma busca de prompt e de perfil ([25d3505](https://github.com/tklsn/generation-core/commit/25d3505))
- Comentários só onde explicam o porquê ([0f059a2](https://github.com/tklsn/generation-core/commit/0f059a2))
- Declara `prompts` uma vez e simplifica a busca do schema dos documentos ([3895965](https://github.com/tklsn/generation-core/commit/3895965))

### 📖 Documentation

- Guia de como expandir o pacote ([33fb8b7](https://github.com/tklsn/generation-core/commit/33fb8b7))
- Cada assunto em um só documento ([3cf37d0](https://github.com/tklsn/generation-core/commit/3cf37d0))

### ✅ Tests

- Reúne a preparação repetida e cobre o único item de uma lista ([8305868](https://github.com/tklsn/generation-core/commit/8305868))

### ❤️ Contributors

- Sidney Alex

## v0.5.3

[compare changes](https://github.com/tklsn/generation-core/compare/v0.5.2...v0.5.3)

### 🚀 Enhancements

- Cancelamento da geração por signal, histórias esperam o BDD e épico inexistente vira erro ([f48d0fb](https://github.com/tklsn/generation-core/commit/f48d0fb))
- **prompts:** Versão v2 dos prompts ([d7c3f2d](https://github.com/tklsn/generation-core/commit/d7c3f2d))

### 💅 Refactors

- Casos de uso herdam de UseCase e o detector de lixo sai do json.ts ([3a293a3](https://github.com/tklsn/generation-core/commit/3a293a3))

### ❤️ Contributors

- Sidney Alex

## v0.5.2

[compare changes](https://github.com/tklsn/generation-core/compare/v0.5.1...v0.5.2)

### 💅 Refactors

- Separa o estado do pipeline e a leitura da resposta do provedor ([b14f597](https://github.com/tklsn/generation-core/commit/b14f597))

### ❤️ Contributors

- Sidney Alex

## v0.5.1

[compare changes](https://github.com/tklsn/generation-core/compare/v0.5.0...v0.5.1)

### 🩹 Fixes

- Preserva o briefing, respeita o Retry-After e corta stream parado ([6f68f00](https://github.com/tklsn/generation-core/commit/6f68f00))
- Corrige nove falhas no reparo e na leitura das respostas ([8819490](https://github.com/tklsn/generation-core/commit/8819490))

### 💅 Refactors

- Uma fonte só para o schema de cada documento ([6cb9a14](https://github.com/tklsn/generation-core/commit/6cb9a14))

### ❤️ Contributors

- Sidney Alex

## v0.5.0

[compare changes](https://github.com/tklsn/generation-core/compare/v0.4.0...v0.5.0)

### 🚀 Enhancements

- ⚠️  Refaz o perfil compact, que passa a gerar campo a campo ([b3817ac](https://github.com/tklsn/generation-core/commit/b3817ac))

### 🩹 Fixes

- Não repete a geração após timeout nem por erro no onProgress ([5393c0f](https://github.com/tklsn/generation-core/commit/5393c0f))

### 💅 Refactors

- Junta as retentativas e tira o estado falso do generateArtifact ([6004b46](https://github.com/tklsn/generation-core/commit/6004b46))
- **provider:** Deixa explícitas as três recuperações de um pedido ([0f85122](https://github.com/tklsn/generation-core/commit/0f85122))

### 📖 Documentation

- Atualiza o README com perfis, paralelismo e callbacks ([632e2f2](https://github.com/tklsn/generation-core/commit/632e2f2))

#### ⚠️ Breaking Changes

- ⚠️  Refaz o perfil compact, que passa a gerar campo a campo ([b3817ac](https://github.com/tklsn/generation-core/commit/b3817ac))

### ❤️ Contributors

- Sidney Alex

## v0.4.0

[compare changes](https://github.com/tklsn/generation-core/compare/v0.3.2...v0.4.0)

### 🚀 Enhancements

- Gera épicos em paralelo com a opção `concurrency` ([35ef51d](https://github.com/tklsn/generation-core/commit/35ef51d))

### 💅 Refactors

- ⚠️  Remove funções de JSON que nenhum app usa ([46e6807](https://github.com/tklsn/generation-core/commit/46e6807))

#### ⚠️ Breaking Changes

- ⚠️  Remove funções de JSON que nenhum app usa ([46e6807](https://github.com/tklsn/generation-core/commit/46e6807))

### ❤️ Contributors

- Sidney Alex

## v0.3.2

[compare changes](https://github.com/tklsn/generation-core/compare/v0.3.1...v0.3.2)

### 💅 Refactors

- Remove duplicação sem mudar comportamento ([526e174](https://github.com/tklsn/generation-core/commit/526e174))
- Melhora a legibilidade e remove código morto ([e382ba2](https://github.com/tklsn/generation-core/commit/e382ba2))

### ❤️ Contributors

- Sidney Alex

## v0.3.1

[compare changes](https://github.com/tklsn/generation-core/compare/v0.3.0...v0.3.1)

### 🚀 Enhancements

- **prompts:** Catálogo de prompts plugável e generateArtifact ([9e12f01](https://github.com/tklsn/generation-core/commit/9e12f01))

### ❤️ Contributors

- Claude

## v0.3.0

[compare changes](https://github.com/tklsn/generation-core/compare/v0.2.2...v0.3.0)

### 🚀 Enhancements

- **export:** ⚠️  Formato v3, comum a D.E.C.K, SofIA, Foz e Castor ([ed4f80f](https://github.com/tklsn/generation-core/commit/ed4f80f))

#### ⚠️ Breaking Changes

- **export:** ⚠️  Formato v3, comum a D.E.C.K, SofIA, Foz e Castor ([ed4f80f](https://github.com/tklsn/generation-core/commit/ed4f80f))

### ❤️ Contributors

- Sidney Alex

## v0.2.2

[compare changes](https://github.com/tklsn/generation-core/compare/v0.2.1...v0.2.2)

### 🚀 Enhancements

- **pipeline:** Opção extraContext, somada ao contexto de cada passo ([80cf5ff](https://github.com/tklsn/generation-core/commit/80cf5ff))

### 🎨 Styles

- Formata o exemplo do extraContext no README ([b4097f4](https://github.com/tklsn/generation-core/commit/b4097f4))

### ❤️ Contributors

- Sidney Alex

## v0.2.1

[compare changes](https://github.com/tklsn/generation-core/compare/v0.2.0...v0.2.1)

### 🩹 Fixes

- **markdown:** Descrição do requisito vem depois do ID dele ([1f33bd9](https://github.com/tklsn/generation-core/commit/1f33bd9))

### ❤️ Contributors

- Sidney Alex

## v0.2.0

[compare changes](https://github.com/tklsn/generation-core/compare/v0.1.5...v0.2.0)

### 💅 Refactors

- ⚠️  Estado tipado com zod, perfil compact, tokens e nova estrutura ([165593f](https://github.com/tklsn/generation-core/commit/165593f))

### 📖 Documentation

- Como funciona, perfil compact, tokens e benchmark por modelo ([5893b21](https://github.com/tklsn/generation-core/commit/5893b21))

### 🤖 CI

- Workflow de testes em PRs e pnpm no release ([22568a0](https://github.com/tklsn/generation-core/commit/22568a0))

#### ⚠️ Breaking Changes

- ⚠️  Estado tipado com zod, perfil compact, tokens e nova estrutura ([165593f](https://github.com/tklsn/generation-core/commit/165593f))

### ❤️ Contributors

- Sidney Alex

## v0.1.5

[compare changes](https://github.com/tklsn/generation-core/compare/v0.1.4...v0.1.5)

### 🏡 Chore

- Install and run lint and formatter ([cee7d96](https://github.com/tklsn/generation-core/commit/cee7d96))

### ❤️ Contributors

- Sidney Alex

## v0.1.4


### 🚀 Enhancements

- Pipeline de geração compartilhado (fase1 #4) ([#4](https://github.com/tklsn/generation-core/issues/4))
- Formato de exportação do projeto (fase1 #5) ([#5](https://github.com/tklsn/generation-core/issues/5))
- ArtifactToMarkdown converte o JSON de um artefato em Markdown ([3dcd606](https://github.com/tklsn/generation-core/commit/3dcd606))
- Diagnóstico de erros no pipeline (onError, motivo no IncompleteResponseError, limpeza de erros residuais) ([9cf8736](https://github.com/tklsn/generation-core/commit/9cf8736))
- Structured outputs (response_format json_schema estrito) e parallel_tool_calls desligado ([5f7e007](https://github.com/tklsn/generation-core/commit/5f7e007))

### 🏡 Chore

- Init repository ([7abf018](https://github.com/tklsn/generation-core/commit/7abf018))
- Adiciona changelogen e o CHANGELOG da v0.1.0 ([e464c31](https://github.com/tklsn/generation-core/commit/e464c31))
- **release:** V0.1.1 ([f885646](https://github.com/tklsn/generation-core/commit/f885646))
- **release:** V0.1.2 ([d9752a6](https://github.com/tklsn/generation-core/commit/d9752a6))
- **release:** V0.1.3 ([7ca6740](https://github.com/tklsn/generation-core/commit/7ca6740))

### 🤖 CI

- Sobe a versão no workflow (changelogen) antes de publicar ([6884010](https://github.com/tklsn/generation-core/commit/6884010))

### ❤️ Contributors

- Sidney Alex

## v0.1.3


### 🚀 Enhancements

- Pipeline de geração compartilhado (fase1 #4) ([#4](https://github.com/tklsn/generation-core/issues/4))
- Formato de exportação do projeto (fase1 #5) ([#5](https://github.com/tklsn/generation-core/issues/5))
- ArtifactToMarkdown converte o JSON de um artefato em Markdown ([3dcd606](https://github.com/tklsn/generation-core/commit/3dcd606))
- Diagnóstico de erros no pipeline (onError, motivo no IncompleteResponseError, limpeza de erros residuais) ([9cf8736](https://github.com/tklsn/generation-core/commit/9cf8736))

### 🏡 Chore

- Init repository ([7abf018](https://github.com/tklsn/generation-core/commit/7abf018))
- Adiciona changelogen e o CHANGELOG da v0.1.0 ([e464c31](https://github.com/tklsn/generation-core/commit/e464c31))
- **release:** V0.1.1 ([f885646](https://github.com/tklsn/generation-core/commit/f885646))
- **release:** V0.1.2 ([d9752a6](https://github.com/tklsn/generation-core/commit/d9752a6))

### ❤️ Contributors

- Sidney Alex

## v0.1.2

[compare changes](https://github.com/tklsn/generation-core/compare/f885646...v0.1.2)

### 🚀 Enhancements

- ArtifactToMarkdown converte o JSON de um artefato em Markdown ([3dcd606](https://github.com/tklsn/generation-core/commit/3dcd606))

### ❤️ Contributors

- Sidney Alex

## v0.1.1


### 🏡 Chore

- Adiciona changelogen, os scripts `bump` e `changelog` e o CHANGELOG da v0.1.0

### ❤️ Contributors

- Sidney Alex ([@silvercent011](http://github.com/silvercent011))

## v0.1.0

### 🚀 Enhancements

- Pipeline de geração compartilhado (fase1, tarefa 4)
- Formato de exportação do projeto (fase1, tarefa 5)

### ❤️ Contributors

- Sidney Alex ([@silvercent011](http://github.com/silvercent011))

