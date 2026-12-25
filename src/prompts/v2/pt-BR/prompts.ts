import type { PromptTemplate } from "../../../ports/generation/PromptCatalog.js";

/** Mudou o texto? Crie uma versão nova: os apps veem em `PROMPTS_VERSION` que o resultado pode mudar. */
export const prompts: Record<string, PromptTemplate> = {
  "sofia:starter:expand-prompt": {
    header: `%{context}%

Complemente e melhore a descrição de projeto acima, considerando o contexto do mercado. Desenvolva melhor as funcionalidades, os fluxos e as sugestões, com pelo menos 10 funcionalidades.

%{general_instructions}%`,
  },

  "sofia:starter:requirement-document": {
    header: `%{context}%

Você é um engenheiro de software encarregado de desenvolver o sistema descrito acima. Elabore o documento de requisitos funcionais e não funcionais. O documento é para um projeto real: nada ilustrativo.

Entre os requisitos não funcionais, cubra também a interface, os atributos de qualidade e as restrições.

%{general_instructions}%`,
  },

  "sofia:starter:project-plan": {
    header: `%{context}%

Você é um engenheiro de software encarregado de desenvolver o sistema descrito acima. Elabore o plano do projeto. Cubra:

- objetivos e escopo;
- cronograma e recursos necessários;
- orçamento;
- riscos;
- comunicação e partes interessadas;
- qualidade;
- gerenciamento de mudanças.

%{general_instructions}%`,
  },

  "sofia:starter:project-scope": {
    header: `%{context}%

Você é um engenheiro de software encarregado de desenvolver o sistema descrito acima. Elabore o documento de escopo do projeto. Cubra:

- descrição do projeto e declaração do escopo;
- critérios de aceitação;
- limites do projeto;
- entregas e a estrutura analítica do projeto (EAP);
- restrições e premissas.

%{general_instructions}%`,
  },

  "sofia:starter:project-architecture": {
    header: `%{context}%

Você é um engenheiro de software encarregado de desenvolver o sistema descrito acima. Elabore o documento de arquitetura de software. Cubra:

- visão geral da arquitetura;
- componentes do sistema e como eles interagem;
- interface do usuário, controladores, serviços e banco de dados, com as tecnologias e as responsabilidades de cada um;
- estratégia de implantação.

%{general_instructions}%`,
  },

  "sofia:starter:epic-map": {
    header: `%{context}%

Você é um gerente de produto. Divida o projeto descrito acima em épicos que, juntos, cubram todas as funcionalidades e requisitos.

Em cada épico:

- o nome diz qual capacidade do produto ele entrega;
- a descrição se basta sozinha: quem usa, o que faz, as regras de negócio, os números e os limites que estão no material, porque os cenários e as histórias serão escritos só a partir dela e das funcionalidades;
- as funcionalidades são específicas e não se repetem em outro épico.

A quantidade de épicos deve fazer sentido para o tamanho do projeto.

%{general_instructions}%`,
  },

  "sofia:starter:map-bdd": {
    header: `%{context}%

Você é um analista de qualidade. Escreva os cenários BDD do épico descrito acima, com o máximo de detalhes que conseguir mapear.

Para cada funcionalidade, cubra o caminho principal, os caminhos alternativos e os erros. Em cada cenário, descreva as condições iniciais (Dado), as ações (Quando) e os resultados esperados (Então).

%{general_instructions}%`,
  },

  "sofia:starter:user-stories": {
    header: `%{context}%

Você é um especialista em engenharia ágil e gestão de produto. Escreva as histórias de usuário necessárias para cobrir completamente o épico descrito acima.

Em cada história:

- a descrição segue a forma "Como [tipo de usuário], quero [ação], para que [valor gerado]" e traz as notas técnicas e as dependências relevantes;
- os critérios de aceitação são objetivos e verificáveis; se houver cenários BDD acima, seja coerente com eles;
- as subtarefas são os passos de desenvolvimento.

%{general_instructions}%`,
  },
};
