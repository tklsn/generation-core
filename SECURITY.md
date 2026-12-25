# Segurança

_Please report vulnerabilities privately, in English or Portuguese, using the link below._

## Como relatar

Relate pelo [formulário privado do GitHub](https://github.com/tklsn/generation-core/security/advisories/new). **Não abra issue, PR nem discussão pública** sobre a falha.

Diga a versão do pacote, o impacto e como reproduzir, de preferência com um exemplo mínimo usando o `MockProvider`. Não envie chaves de API nem dados reais.

## Versões com suporte

Só a última versão publicada no GitHub Packages recebe correções de segurança.

## O que cabe ao pacote e o que cabe ao app

- **Chave de API:** o app a passa para `createProvider`. O pacote a mantém só em memória, no provedor, e a envia ao endereço configurado (`baseURL` ou o padrão do serviço). Ele não a grava no estado nem no arquivo exportado. Uma falha que quebre isso é vulnerabilidade.
- **Dados do app:** o export leva como estão os `extras` e os campos que o app acrescentou aos documentos. Não guarde segredos neles.
- **Conteúdo enviado:** o prompt, o `extraContext` e os artefatos anteriores vão para o provedor de IA que o app escolheu.
- **Saída do modelo e arquivos importados:** são dados não confiáveis. O pacote confere o formato, não se o conteúdo é seguro. `artifactToMarkdown` não remove HTML nem links: quem exibe o texto precisa sanitizá-lo. Não execute esse conteúdo como código ou comando.

Resposta errada ou de baixa qualidade do modelo não é falha de segurança: abra uma issue comum.
