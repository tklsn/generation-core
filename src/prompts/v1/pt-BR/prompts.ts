// Gerado a partir de deck/prompts.ts (somente as chaves sofia:starter:*), v1, pt-BR.
// Idêntico ao export de produção do synomilia (relatorios/anexos/prompts-producao.json).
// Não edite o texto sem criar uma nova versão (v2).
import type { PromptEntry } from "../../../domain/generation/types.js";

export const prompts: Record<string, PromptEntry> = {
  "sofia:starter:epic-map": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "%{context}%\n\nDescrição de telas de um aplicativo utilizando o seguinte contexto fornecido abaixo nas próximas mensagens.\nAs telas, critérios de aceite e outros itens devem ser as mais detalhadas e sua quantidade devem estar alinhadas e fazer sentido de acordo com as funcionalidades e contexto informado.\n\n%{general_instructions}%",
    },
  },
  "sofia:starter:expand-prompt": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "Complemente e melhore e devolva em formato markdown a seguinte descrição utilizando o contexto do mercado e desenvolvendo melhor itens como funcionalidades, fluxos e sugestões. Pelo menos 10 funcionalidades devem ser desenvolvidas: %{context}%\n\n%{general_instructions}%",
    },
  },
  "sofia:starter:map-bdd": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "%{context}%\nImagine que você é um arquiteto de software, usando o contexto do JSON acima, preciso dos cenários de um BDD estruturado em Markdown com o máximo de detalhes que conseguir mapear utilizando o template da mensagem a seguir. \n%{general_instructions}%",
      loop: [
        "Funcionalidade: <Nome da funcionalidade>\n- Para <benefício>\n- Como <papel>\n- Eu quero <comportamento>",
        "@<tag>\n<Número do Cenário> - Cenário: <Nome do cenário>\n- Dado <condição>\n- Quando <ação>\n- Então <resultado esperado>",
      ],
    },
  },
  "sofia:starter:project-architecture": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "%{context}%\nVocê é um engenheiro de software encarregado de desenvolver um novo sistema. Sua tarefa é elaborar um Documento de Arquitetura de Software com base no contexto fornecido acima em markdown. Irei adicionar cada etapa em uma mensagem diferente, quero me responda em markdown seguindo os templates que vou adicionar em cada mensagem. %{general_instructions}%",
      loop: [
        "1. Introdução\n[Descrição da aplicação e propósito do documento]",
        "2. Visão Geral da Arquitetura\n[Explicação da arquitetura geral do sistema]",
        "3. Diagrama de Componentes\n[Explicações sobre os componentes do sistema e suas interações]",
        "4. Interface do Usuário (User Interface - UI)\n* Descrição:\n[Explicação da camada de apresentação do sistema]\n* Tecnologias:\n[Tecnologias utilizadas na interface do usuário]\n* Funcionalidades:\n[Principais funcionalidades e interações da interface do usuário]",
        "5. Controladores (Controllers)\n* Descrição: \n[Explicação da camada de controle e gerenciamento das requisições]\n* Tecnologias:\n[Tecnologias utilizadas nos controladores]\n* Funcionalidades: \n[Principais funcionalidades dos controladores]",
        "6. Serviços (Services)\n* Descrição:\n[Explicação da camada de serviços e lógica de negócio]\n* Tecnologias:\n[Tecnologias utilizadas nos serviços]\n* Funcionalidades:\n[Principais funcionalidades dos serviços]",
        "7. Banco de Dados (Database)\n* Descrição:\n[Explicação da camada de persistência de dados]\n* Tecnologias: \n[Tecnologias utilizadas no banco de dados]\n* Funcionalidades:\n[Principais funcionalidades de armazenamento e consulta de dados]",
        "8. Visão de Implantação\n[Descrição da estratégia de implantação do sistema]",
      ],
    },
  },
  "sofia:starter:project-plan": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "%{context}%\nVocê é um engenheiro de software encarregado de desenvolver um novo sistema. Sua tarefa é elaborar um Plano de Projeto com base no contexto fornecido acima em markdown. Irei adicionar cada etapa em uma mensagem diferente, quero me responda em markdown. %{general_instructions}%",
      loop: [
        "1. Objetivos do Projeto:\n[...]",
        "2. Escopo do Projeto:\n[...]",
        "3. Cronograma:\n[em tabelas]\n[...]",
        "4. Recursos Necessários:\n[...]",
        "5. Orçamento:\n[...]",
        "6. Riscos:\n[...]",
        "7. Comunicação:\n[...]",
        "8. Qualidade:\n[...]",
        "9. Stakeholders (Partes Interessadas):\n[...]",
        "10. Gerenciamento de Mudanças:\n[...]",
      ],
    },
  },
  "sofia:starter:project-scope": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "%{context}%\nVocê é um engenheiro de software encarregado de desenvolver um novo sistema. Sua tarefa é elaborar um Documento de Escopo do Projeto com base no contexto fornecido acima em markdown. Irei adicionar cada etapa em uma mensagem diferente, quero me responda em markdown. %{general_instructions}%",
      loop: [
        "1. Descrição do Projeto:\n[...]",
        "2. Declaração do Escopo:\n[...]",
        "3. Critérios de Aceitação:\n[...]",
        "4. Limites do Projeto:\n[...]",
        "5. Entregas:\n[em tabelas]\n[...]",
        "6. Restrições e Assunções:\n[...]",
        "7. Estrutura Analítica do Projeto (EAP):\n[...]",
      ],
    },
  },
  "sofia:starter:requirement-document": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "%{context}% \\nVocê é um engenheiro de software encarregado de desenvolver um novo sistema. Sua tarefa é elaborar o documento de requisitos funcionais e não funcionais para este sistema. Não quero nada ilustrativo, quero o documento para um projeto real. Irei adicionar cada etapa em uma mensagem diferente, quero me responda em markdown. %{general_instructions}%",
      loop: [
        "1. Requisitos Funcionais:\n[...]",
        "2. Requisitos Não Funcionais:\n[...]",
        "3. Requisitos de interface:\n[...]",
        "4. Atributos de qualidade\n[...]",
        "5. Restrições\n[...]",
      ],
    },
  },
  "sofia:starter:user-stories": {
    parameters: {
      context: {
        type: "string",
      },
      general_instructions: {
        type: "string",
      },
    },
    prompts: {
      header:
        "Você é um especialista em engenharia ágil e product management. Sua tarefa é escrever user stories detalhadas e bem estruturadas com base na descrição do épico fornecida. As user stories devem ser claras, orientadas ao valor para o usuário e com critérios de aceitação objetivos. Responda em markdown.\n\n%{general_instructions}%",
      loop: [
        "Com base na descrição do épico abaixo, escreva as **User Stories** detalhadas:\n\n%{context}%\n\n---\n\nPara cada user story, siga o formato:\n\n## US-[N]: [Título da User Story]\n\n**Como** [tipo de usuário],\n**Quero** [ação ou funcionalidade],\n**Para que** [benefício ou valor gerado].\n\n### Critérios de Aceitação\n- [ ] [Critério 1]\n- [ ] [Critério 2]\n- [ ] [Critério N]\n\n### Notas Técnicas\n[Observações técnicas relevantes para o desenvolvimento]\n\n### Dependências\n[Outras user stories ou sistemas dos quais esta depende]\n\nEscreva todas as user stories necessárias para cobrir completamente o épico. Retorne o resultado completo em markdown.",
      ],
    },
  },
};
