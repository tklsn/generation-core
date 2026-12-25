# 14. Pipeline como máquina de estados e compatibilidade com modelos

Registro histórico: entrou na `main` pelo PR #9, em dezembro de 2026. O funcionamento atual está em [como-funciona.md](../como-funciona.md).

## O que mudou

**Correções**

- `artifactToMarkdown` perdia os cenários de BDD (e `id`, `priority`, `category`, `technology`). O Sofia grava essa saída.
- As histórias não recebiam o BDD, porque os dois rodavam em paralelo. Agora todo o BDD vem antes.
- Épicos, histórias e BDD passam a ser validados.
- JSON com texto em volta é salvo limpo.
- Falha no `onChange` não refaz a chamada ao modelo (agora o erro sai de `runPipeline`).
- Erros 4xx (exceto 408 e 429) e timeout não são repetidos.
- Erro dentro de `onError` ou `onProgress` vai para o console.

**Máquina de estados**: `src/domain/generation/machine.ts` (transições) e `steps.ts` (lista de passos).

**Modelos**: sem `temperature`; fallback schema → tool → tool `auto` → schema em texto; modelos sem `system` ou sem `parallel_tool_calls`.

**Organização**: pastas `domain`, `ports`, `adapters`, `usecases`. Os exports públicos são os mesmos.

**CI**: `test.yml` em PRs; release com pnpm e `concurrency`.

## Mudanças de comportamento para quem consome

- A fase por épico fica mais lenta (BDD e histórias em sequência).
- Respostas que antes eram aceitas agora podem virar `FAILURE`.
- `deck` e `sofia-app` usam `^0.1.x`: recebem tudo na próxima instalação.
- Projetos já gravados no Sofia precisam refazer o BDD para recuperar os cenários.

## Pendências

- Estilo TKLSN do oxfmt (sem ponto e vírgula, aspas simples): rodar em commit à parte, depois desta revisão.
- `sofia-app`: passar `onError` e usar `structured_outputs` para OpenAI.
- Prompts v2, cancelamento e registro único de provedores.
