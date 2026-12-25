# Como expandir o pacote

O `@tklsn/generation-core` gera um projeto em passos: contexto ampliado, requisitos, plano, escopo, arquitetura, épicos e, por épico, cenários BDD e histórias de usuário. O app pode adicionar, trocar e remover passos sem alterar o pacote. A lista de passos é um `Workflow`. Sem nenhum, vale o `defaultWorkflow`. Instalação e uso básico estão no [README](../README.md).

## Um exemplo completo

Um passo `personas`, um por projeto, usado pelos épicos. O plano de projeto sai da lista.

```ts
import * as z from "zod";
import { createProvider, createState, defaultWorkflow, runPipeline } from "@tklsn/generation-core";

const Personas = z.object({
  personas: z.array(z.object({ name: z.string().min(1), goal: z.string().min(1) })).min(1),
});

const workflow = defaultWorkflow
  .add(
    {
      kind: "personas",
      scope: "project",
      schema: Personas,
      prompt: { header: "%{context}%\n\nDescreva as personas do produto.\n\n%{general_instructions}%" },
      uses: ["prompt", "expandedPrompt"],
    },
    { after: "expandedPrompt" },
  )
  .change("epics", (step) => ({
    uses: [...step.uses, "personas"],
    usesPrevious: [...(step.usesPrevious ?? []), "personas"],
  }))
  .remove("projectPlan");

const provider = createProvider({ provider: "openai", apiKey: process.env.OPENAI_API_KEY });
const state = createState({ title: "Meu app", prompt: "controle de gastos pessoais", model: "gpt-5.4-mini" });

await runPipeline(state, { provider, workflow });

const personas = state.extras?.personas?.content as z.infer<typeof Personas> | undefined;
const status = state.extras?.personas?.status; // "SUCCESS"
```

- `add`, `change` e `remove` devolvem outro `Workflow`. O original não muda.
- O resultado de um passo do app fica em `state.extras[kind]`, como `{ status, content }`. Nos passos por épico, em `epic.extras[kind]`. O `content` é `unknown`: o app faz o cast.
- A falha de um passo aparece em `state.errors`, com a chave `kind` ou `kind:epicId`.
- Passe o mesmo `workflow` em todo `runPipeline` e `retryArtifact` do projeto.
- Montagem inválida lança `WorkflowError` na hora, com o passo e o que fazer.

Os trechos abaixo continuam deste exemplo (`provider`, `state`, `workflow`, `z` e `Personas`).

## Quero fazer X, uso Y

| Quero                                  | Uso                                                          |
| -------------------------------------- | ------------------------------------------------------------ |
| Um passo novo, uma vez por projeto     | [`add` com `scope: "project"`](#passo-por-projeto)           |
| Um passo novo em cada épico            | [`add` com `scope: "epic"`](#passo-por-épico)                |
| Um passo depois de tudo                | [`uses: ["epics"]`](#passo-no-fim)                           |
| Mudar o que um passo recebe            | [`uses` e `usesPrevious`](#o-que-entra-no-contexto)          |
| Mudar o formato ou tirar um passo      | [`change` e `remove`](#trocar-e-remover)                     |
| Outro modelo ou provedor em um passo   | [`model`, `provider`, `profile`](#modelo-provedor-e-perfil)  |
| Controlar as chamadas ao modelo        | [`generateFrom` e `askModel`](#gerador-próprio)              |
| Recusar respostas que o schema aceita  | [`check` e `filters`](#regras-de-validação)                  |
| Trocar o prompt de um passo            | [`prompts` ou `prompt`](#prompts)                            |
| Outro idioma                           | [`texts` e `locale`](#textos-e-idioma)                       |
| Gerar algo fora do projeto             | [`generateArtifact`](#geração-avulsa)                        |
| Guardar ou trocar o projeto entre apps | [`extras`, exportar e importar](#salvar-exportar-e-importar) |
| Gerar um passo de novo                 | [`retryArtifact`](#refazer-um-passo)                         |

## Passos

### Passo por projeto

Obrigatórios: `kind`, `scope`, `schema` (um `z.object`) e `uses`. O `kind` começa com letra e tem só letras, números, `_` e `-`. Sem `promptRef`, vale o `kind`. Sem `name` (o nome da tool), também sai do `kind`.

A posição vem de `{ after }` ou `{ before }`. Sem eles, o passo entra antes dos épicos, ou no fim se citar `epics`. Os passos de projeto rodam um por vez, e a falha de um para o pipeline.

Adicionar um passo a um projeto pronto roda só o passo novo. Os seguintes continuam como estavam até serem [refeitos](#refazer-um-passo).

### Passo por épico

Roda uma vez em cada épico e precisa vir depois de `epics`. Sem posição, entra depois do último passo por épico. Se outro passo por épico for usá-lo, coloque antes dele.

```ts
const Risks = z.object({ risks: z.array(z.string().min(1)).min(1) });

const withRisks = workflow.add({
  kind: "riscos",
  scope: "epic",
  schema: Risks,
  prompt: { header: "%{context}%\n\nListe os riscos deste épico.\n\n%{general_instructions}%" },
  uses: ["name", "description", "features", "userStories"],
});

await runPipeline(state, { provider, workflow: withRisks, concurrency: 4 });
const risks = state.epics[0]?.extras?.riscos?.content as z.infer<typeof Risks> | undefined;
```

Ele espera os passos do mesmo épico que cita. Se um que entraria no contexto falhar, ele fica para a próxima execução. A falha em um épico não para os outros.

### Passo no fim

Um passo de projeto colocado depois dos passos por épico roda no fim, e só se todos eles terminaram em todos os épicos.

```ts
const Roadmap = z.object({
  phases: z.array(z.object({ name: z.string().min(1), epics: z.array(z.string().min(1)).min(1) })).min(1),
});

const withRoadmap = workflow.add({
  kind: "roadmap",
  scope: "project",
  schema: Roadmap,
  prompt: { header: "%{context}%\n\nDivida os épicos em fases.\n\n%{general_instructions}%" },
  uses: ["epics"],
});

await runPipeline(state, { provider, workflow: withRoadmap });
const roadmap = state.extras?.roadmap?.content as z.infer<typeof Roadmap> | undefined;
```

`epics` entrega, de cada épico, `name`, `description`, `features` e o título e a descrição das histórias. O resultado dos passos por épico do app entra junto, pelo `kind`. O BDD não entra. Um passo de projeto não pode citar um passo por épico diretamente.

## O que entra no contexto

O contexto entra no prompt no lugar de `%{context}%`. Um prompt sem essa marca não recebe nada. `uses` lista o que entra, na ordem:

| Item                              | O que é                        | Quem pode usar   |
| --------------------------------- | ------------------------------ | ---------------- |
| `prompt`                          | a ideia original do projeto    | qualquer passo   |
| `kind` de um passo anterior       | o resultado dele               | qualquer passo\* |
| `name`, `description`, `features` | os campos do épico em execução | passo por épico  |

\* Um passo de projeto não cita passo por épico.

O [`contextMode`](../README.md#contextmode) escolhe a lista:

- `accumulated` (padrão): vale `uses`.
- `previous` (padrão no perfil `compact`): vale `usesPrevious`. Sem ele, vale só o último item de `uses`.

Atenção ao trocar `uses` em um passo existente:

- `epics`, `bdd` e `userStories` têm `usesPrevious` próprio. Em `previous`, mudar só `uses` não tem efeito: mude também `usesPrevious`.
- Os documentos não têm. Em `previous`, um item acrescentado no fim de `uses` **substitui** o documento anterior. Para manter os dois, informe `usesPrevious`.

Nada entra sozinho: um passo novo só chega aos outros se eles o citarem. O `extraContext` do pipeline vai no fim do contexto de todos os passos.

## Trocar e remover

`change(kind, mudanças)` aceita um objeto ou uma função que recebe o passo atual. `kind` e `scope` não mudam. `remove(kind)` tira o passo também do `uses` dos outros.

```ts
import { defaultWorkflow, ProjectPlanSchema } from "@tklsn/generation-core";

const Plan = ProjectPlanSchema.extend({ budget: z.string().min(1).describe("Orçamento estimado.") });

const custom = defaultWorkflow.change("projectPlan", { schema: Plan }).remove("bdd");
```

Limites do `schema` nos passos do pacote:

| Passo                | O que pode                            |
| -------------------- | ------------------------------------- |
| 5 documentos e `bdd` | acrescentar campos, com `.extend()`   |
| `epics`              | nada: para dados novos, um passo novo |
| `userStories`        | nada: para dados novos, um passo novo |

Não mude o tipo dos campos originais: os outros passos, os outros apps e a exportação contam com eles. Um resultado fora do formato original faz o passo falhar.

Para um formato totalmente diferente, use `remove` e `add` com outro `kind`. `epics` só pode ser removido depois dos passos por épico.

## Modelo, provedor e perfil

`model`, `provider` e `profile` de um passo valem mais que os do pipeline.

```ts
const local = createProvider({ provider: "lmstudio" });

const mixed = workflow
  .change("epics", { model: "gpt-5.4" })
  .change("userStories", { provider: local, model: "ibm/granite-4-h-tiny", profile: "compact" });

await runPipeline(state, { provider, workflow: mixed });
```

Sem modelo em algum passo (nem no passo, nem nas opções, nem em `state.model`), `runPipeline` lança `MissingModelError` antes de começar. Um passo `compact` também usa `contextMode: "previous"`, se o pipeline não definir outro.

## Gerador próprio

`profile` aceita `"default"`, `"compact"` ou um `Generator`, no passo, no pipeline ou em `generateArtifact`. `generateFrom` monta o `Generator`: você escreve o rascunho, ele cuida da validação e do reparo. `askModel` faz uma chamada com o provedor, o modelo, a contagem de tokens e o cancelamento da geração.

```ts
import { askModel, draftOf, generateFrom } from "@tklsn/generation-core";

const reviewer = generateFrom((header, generation) => {
  const { artifact } = generation;
  return askModel(
    generation,
    [
      { role: "system", content: header },
      { role: "user", content: "Responda como um revisor exigente." },
    ],
    artifact.schema,
    { name: artifact.name, description: artifact.description, onChunk: generation.onProgress },
  ).catch(draftOf);
});

const reviewed = workflow.change("personas", { profile: reviewer });
```

`draftOf` aproveita como rascunho uma resposta com campo errado, para o reparo refazer só o que está ruim.

Um `Generator` escrito sem `generateFrom` devolve o valor final: não passa por `check`, `filters` nem pela validação do schema. A exceção são os passos do pacote, que sempre precisam sair no formato original.

Todo passo precisa de um prompt, mesmo com gerador próprio. Se o gerador não o usa, informe `prompt: { header: "" }`.

## Regras de validação

- `check` é do passo. Recebe o artefato inteiro, já válido no schema, e devolve os problemas. O `path` de cada um diz o que refazer: um item de lista ou um campo de topo. Com `path: []`, o passo inteiro é tentado de novo.
- `filters` é do pipeline. Cada filtro recebe cada texto da resposta e devolve o motivo da recusa, ou `undefined`. Somam-se às [proteções do pacote](../README.md#proteções-contra-respostas-ruins).

```ts
import type { TextFilter } from "@tklsn/generation-core";

const checked = workflow.change("personas", {
  check: ({ personas }: z.infer<typeof Personas>) =>
    personas.length >= 2 ? [] : [{ path: ["personas"], message: "precisa de pelo menos duas personas" }],
});
const noTodo: TextFilter = (text) => (text.includes("TODO") ? "deixou um TODO" : undefined);

await runPipeline(state, { provider, workflow: checked, filters: [noTodo] });
```

Item de lista que não se conserta depois de três rodadas é descartado, se a lista tiver outros. O reparo está em [howtowork.md](howtowork.md#repair). As duas regras valem só para o que é gerado: passos já em `SUCCESS` não são conferidos de novo.

## Prompts

O pacote procura o prompt nesta ordem:

1. no catálogo `prompts`, pela chave `promptRef` (nos passos do app, o `kind`);
2. no `prompt` do passo;
3. nos prompts do pacote.

`%{context}%`, `%{general_instructions}%` (a instrução de idioma) e `%{lang}%` são trocados. O texto do app vai como foi escrito: o pedido de detalhe no fim só entra nos prompts do pacote. Use `prompt` para o texto fixo do app e [`prompts`](../README.md#prompts-e-artefatos-do-app) para textos guardados fora do código.

```ts
import type { PromptCatalog, PromptTemplate } from "@tklsn/generation-core";

const texts: Record<string, PromptTemplate> = {
  personas: { header: "%{context}%\n\nDescreva três personas.\n\n%{general_instructions}%" },
  "sofia:starter:epic-map": { header: "%{context}%\n\nListe os épicos.\n\n%{general_instructions}%" },
};
const prompts: PromptCatalog = { version: "meu-app-1", get: (key) => texts[key] };

await runPipeline(state, { provider, workflow, prompts });
```

As chaves do pacote começam com `sofia:starter:` e saem de `listPromptKeys()`. Passo sem prompt lança `PromptNotFoundError` antes de chamar o modelo.

## Textos e idioma

São três coisas:

- `state.language`: o idioma da **saída**;
- `locale`: o idioma dos **prompts**, repassado a `prompts.get(key, locale)`;
- `texts`: os outros textos que o pacote envia ao modelo (correção, reparo, pedidos do `compact`). Troque só os que quiser. A lista está em `DEFAULT_TEXTS`.

Os prompts do pacote só existem em pt-BR. Com outro `locale`, todo passo precisa de prompt no catálogo ou no passo, senão vem `PromptLocaleNotAvailableError`.

```ts
import type { PromptCatalog, PromptTemplate } from "@tklsn/generation-core";

// Uma entrada para cada passo do workflow.
const english: Record<string, PromptTemplate> = {
  "sofia:starter:expand-prompt": { header: "%{context}%\n\nExpand this idea.\n\n%{general_instructions}%" },
};
const prompts: PromptCatalog = { get: (key, locale) => (locale === "en-US" ? english[key] : undefined) };

const otherState = createState({ title: "My app", prompt: "expense tracker", language: "en", model: "gpt-5.4-mini" });

await runPipeline(otherState, {
  provider,
  workflow,
  prompts,
  locale: "en-US",
  texts: { language: (language) => `Answer in ${language}.`, start: "Run the task above." },
});
```

As mensagens de erro do pacote continuam em português, inclusive os motivos enviados ao modelo na correção. As descrições das tools e dos campos dos schemas do pacote também. `artifactToMarkdown(content, labels)` aceita os rótulos do app.

## Geração avulsa

`generateArtifact` gera um artefato fora do projeto, com o mesmo tratamento dos passos: saída estruturada, reparo só do campo ou item com problema, retentativas e a resposta ruim devolvida ao modelo. Não lê nem grava estado, devolve `{ value, usage }` e **lança** o erro se todas as tentativas falharem.

Obrigatórios: `provider`, `model`, `promptRef`, `schema` e `context` (entra em `%{context}%`). Opcionais:

| Opção                                            | Para que serve                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `prompt`, `prompts`                              | texto do prompt, ou o catálogo do app                                                             |
| `params`                                         | outros `%{nome}%` do prompt; não substituem `context`, `general_instructions` nem `lang`          |
| `language`                                       | idioma da saída (padrão: `"pt-BR"`)                                                               |
| `name`                                           | nome da tool enviada ao modelo (padrão: o fim de `promptRef`, com `_` no lugar dos outros sinais) |
| `description`                                    | descrição da tool (padrão: vazia)                                                                 |
| `keyList`                                        | campo de lista, de itens com `name`, que o perfil `compact` completa com uma segunda pergunta     |
| `onProgress`                                     | texto parcial; sem ele, a primeira resposta é pedida sem streaming                                |
| `onUsage`                                        | tokens de cada requisição, inclusive das retentativas e dos reparos                               |
| `maxRetries`, `retryDelayMs`                     | [retentativas](../README.md#retentativas)                                                         |
| `onError`                                        | chamado a cada tentativa que falha; `key` é o `promptRef`                                         |
| `signal`                                         | [cancelamento](../README.md#cancelar)                                                             |
| `check`, `filters`, `profile`, `texts`, `locale` | os mesmos dos passos e do pipeline, descritos acima                                               |

```ts
import { generateArtifact } from "@tklsn/generation-core";

const { value, usage } = await generateArtifact({
  provider,
  model: "gpt-5.4-mini",
  promptRef: "meu-app:riscos",
  prompt: { header: "%{context}%\n\nListe os riscos.\n\n%{general_instructions}%" },
  schema: z.object({ risks: z.array(z.string().min(1)).min(1) }),
  context: state.prompt,
});
```

## Salvar, exportar e importar

Cada app precisa salvar `state.extras` e o `extras` de cada épico no próprio banco. Sem isso, o passo do app é gerado de novo e o resultado se perde.

```ts
import { exportProject, importProject } from "@tklsn/generation-core";

const row = {
  extras: JSON.stringify(state.extras ?? {}),
  epics: state.epics.map((epic) => ({ id: epic.id, extras: JSON.stringify(epic.extras ?? {}) })),
};

const file = exportProject(state);
const copy = importProject(file, { workflow });
```

Os `extras` vão inteiros para o arquivo exportado, que sai na versão 4: não guarde segredos neles. Com `{ workflow }`, o conteúdo é conferido na importação. As regras estão em [formato-do-projeto.md](formato-do-projeto.md#v4-projetos-com-passos-do-app).

## Refazer um passo

```ts
import { retryArtifact } from "@tklsn/generation-core";

await retryArtifact(state, { provider, workflow }, "personas");
```

O que é apagado e gerado de novo:

| Passo refeito | Apaga                                                                                   |
| ------------- | --------------------------------------------------------------------------------------- |
| de projeto    | ele e os passos de projeto seguintes; se `epics` estiver entre eles, os épicos inteiros |
| por épico     | só ele, no épico `epicId` (quarto argumento) ou em todos                                |

Refazer um passo por épico não refaz quem o usou, nem os passos do fim. Peça cada um deles também:

```ts
const full = withRisks.add({
  kind: "resumoDeRiscos",
  scope: "project",
  schema: z.object({ summary: z.string().min(1) }),
  prompt: { header: "%{context}%\n\nResuma os riscos.\n\n%{general_instructions}%" },
  uses: ["epics"],
});

await retryArtifact(state, { provider, workflow: full }, "riscos", state.epics[0]?.id);
await retryArtifact(state, { provider, workflow: full }, "resumoDeRiscos");
```

Depois de apagar, o pipeline roda e também completa o que estava pendente. `kind` fora do `workflow` lança `UnknownStepError`, sem mexer no estado.
