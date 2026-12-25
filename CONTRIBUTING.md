# Como contribuir

_Issues and pull requests are welcome in English or Portuguese._

Issues e PRs em português ou inglês são bem-vindos. Para uma mudança grande, abra uma issue antes, para combinarmos o caminho. Falha de segurança não vai em issue: veja [SECURITY.md](SECURITY.md).

## Preparar o ambiente

O pacote declara Node 20 ou mais novo (`engines`), mas os testes usam o Vitest 5, que não roda no Node 20. Para desenvolver, use o Node 22 (22.12 ou mais novo), o mesmo do CI. O pnpm vem pelo corepack, na versão fixada no `package.json`:

```bash
corepack enable
pnpm install
```

| Comando           | O que faz                                     |
| ----------------- | --------------------------------------------- |
| `pnpm test`       | roda os testes, sem rede e sem chave de API   |
| `pnpm test:watch` | roda os testes de novo a cada mudança         |
| `pnpm lint`       | `oxlint` e checagem de tipos (`tsc --noEmit`) |
| `pnpm fmt`        | formata os arquivos                           |
| `pnpm fmt:check`  | só confere a formatação                       |
| `pnpm build`      | gera `dist/` (ESM, CommonJS e tipos)          |

## Onde fica cada coisa

- `src/domain`: tipos, schemas, passos e regras, sem rede.
- `src/ports`: contratos, como `Provider` e `PromptCatalog`.
- `src/adapters`: implementações dos contratos (provedores de IA e `MockProvider`).
- `src/usecases`: o pipeline, as retentativas, a validação e os perfis.
- `src/prompts`: prompts versionados e os outros textos enviados ao modelo.
- `src/export`: exportação e importação de projetos.

O mapa completo e as decisões estão em [docs/como-funciona.md](docs/como-funciona.md). Antes de propor um passo novo no pacote, veja se o app já consegue adicioná-lo por fora: [docs/como-expandir.md](docs/como-expandir.md).

## Testes

Os testes ficam em `test/` e nunca chamam um provedor real. Use o `MockProvider`, que responde com um JSON válido para o schema pedido ou com o que você definir. Para testar o provedor HTTP, use o `fakeFetch`. Ele e outros atalhos estão em `test/helpers.ts`.

Correção de bug vem com um teste que falha sem ela.

## Mudanças que pedem cuidado

- **Formato de export:** apps diferentes trocam esses arquivos, e campo desconhecido é erro. Campo novo no formato exige uma versão nova do schema, e as versões antigas precisam continuar importando. Regras em [docs/formato-do-projeto.md](docs/formato-do-projeto.md#regras).
- **Prompts:** texto novo de prompt exige uma versão nova; não edite uma versão já publicada. No PR, diga com qual provedor e modelo você testou e mostre o antes e o depois.
- **Chaves `sofia:starter:*`:** são API pública, porque os apps as usam para trocar prompts. Não as renomeie.

## Commits

Usamos [Conventional Commits](https://www.conventionalcommits.org/pt-br/), porque a versão e o changelog saem deles:

- `feat:` funcionalidade nova;
- `fix:` correção;
- `docs:`, `refactor:`, `test:`, `chore:` para o resto;
- `!` depois do tipo (`feat!:`) quando a mudança quebra quem já usa o pacote.

Exemplo: `fix(export): mantém o status dos épicos ao importar`.

## Abrir um PR

1. Faça um fork e crie um branch a partir da `main`.
2. Faça a mudança, com testes, e atualize a documentação se o uso mudar.
3. Rode `pnpm fmt:check`, `pnpm lint`, `pnpm test` e `pnpm build`. O CI confere esses quatro em cada PR.
4. Abra o PR para a `main`, dizendo o que muda e por quê.

Não suba a versão do `package.json` nem edite o `CHANGELOG.md`: isso acontece no release.

## Publicar uma versão

Só para quem administra o repositório, porque a `main` só aceita PR dos demais. O merge de um PR não publica nada. Para publicar o que já está na `main`:

```bash
pnpm release
```

O comando calcula a versão pelos commits, atualiza o `CHANGELOG.md` e envia o commit e a tag. A tag dispara o workflow que confere tudo de novo, publica no GitHub Packages e cria a release, marcada como **Latest**.

## Licença

Ao contribuir, você concorda que sua contribuição seja distribuída sob a licença [MIT](LICENSE) do projeto.
