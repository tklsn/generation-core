// Gerado a partir das tools v1 (prompts/v1/pt-BR/tools.ts): o zod é a fonte única do formato, dos tipos e do JSON Schema enviado ao modelo.
// As descrições são o texto que o modelo lê; não as edite sem criar nova versão (v2).
import { z } from "zod";

export const ExpandedPromptSchema = z.object({
  overview: z
    .string()
    .min(1)
    .describe(
      "Visão geral abrangente do projeto: contexto de negócio, problema que resolve, público-alvo, diferencial competitivo e valor gerado. Deve ser suficientemente detalhada para substituir um briefing verbal.",
    ),
  features: z
    .array(
      z.object({
        name: z.string().min(1).describe("Nome específico e descritivo da funcionalidade."),
        description: z
          .string()
          .min(1)
          .describe(
            "Descrição detalhada: o que faz, como funciona, quem usa, quais regras de negócio se aplicam e qual valor entrega. Não use linguagem vaga.",
          ),
      }),
    )
    .min(1)
    .describe(
      "Lista completa de funcionalidades do sistema — mínimo de 10. Para cada uma, descreva o comportamento esperado, os casos de uso cobertos e o valor gerado ao usuário.",
    ),
  flows: z
    .array(
      z
        .string()
        .min(1)
        .describe("Descrição completa de um fluxo: ator, ponto de partida, passos sequenciais e resultado esperado."),
    )
    .min(1)
    .describe(
      "Fluxos principais do sistema descrevendo jornadas completas do usuário — do ponto de entrada ao objetivo final. Inclua variações relevantes e casos de borda.",
    ),
  suggestions: z
    .array(z.string().min(1).describe("Sugestão específica com justificativa de valor."))
    .min(1)
    .describe(
      "Sugestões adicionais de melhorias, funcionalidades complementares ou integrações que agregariam valor ao produto. Justifique cada sugestão brevemente.",
    ),
});
export type ExpandedPrompt = z.infer<typeof ExpandedPromptSchema>;

export const RequirementDocumentSchema = z.object({
  section_title: z.string().min(1).describe("Título da seção de requisitos."),
  functional_requirements: z
    .array(
      z.object({
        id: z.string().min(1).describe("Identificador único no formato RF-N (ex: RF-1, RF-2)."),
        description: z
          .string()
          .min(1)
          .describe(
            "Descrição detalhada e completa do requisito funcional: comportamento esperado do sistema, regras de negócio aplicáveis, entradas e saídas envolvidas.",
          ),
        priority: z.enum(["alta", "média", "baixa"]).describe("Prioridade do requisito para o produto."),
      }),
    )
    .min(1)
    .describe(
      "Lista completa de requisitos funcionais. Cubra todas as funcionalidades do sistema — não omita requisitos por considerar óbvios.",
    ),
  non_functional_requirements: z
    .array(
      z.object({
        id: z.string().min(1).describe("Identificador único no formato RNF-N (ex: RNF-1, RNF-2)."),
        description: z
          .string()
          .min(1)
          .describe(
            "Descrição detalhada do requisito não funcional com métricas ou critérios de aceitação quando aplicável (ex: 'tempo de resposta inferior a 200ms para 95% das requisições').",
          ),
        category: z
          .string()
          .min(1)
          .describe(
            "Categoria do requisito — seja específico (ex: 'performance', 'segurança', 'usabilidade', 'disponibilidade', 'conformidade', 'manutenibilidade').",
          ),
      }),
    )
    .min(1)
    .describe(
      "Lista completa de requisitos não funcionais. Inclua requisitos de performance, segurança, usabilidade, disponibilidade, manutenibilidade e conformidade.",
    ),
});
export type RequirementDocument = z.infer<typeof RequirementDocumentSchema>;

export const ProjectPlanSchema = z.object({
  section_title: z.string().min(1).describe("Título da seção do plano."),
  content: z
    .string()
    .min(1)
    .describe(
      "Descrição completa do plano: abordagem de execução, metodologia, estratégia de riscos, dependências críticas e critérios de sucesso da fase.",
    ),
  tasks: z
    .array(
      z
        .string()
        .min(1)
        .describe(
          "Tarefa específica com contexto suficiente para execução — inclua entregável esperado quando relevante.",
        ),
    )
    .min(1)
    .describe(
      "Lista detalhada de todas as tarefas do projeto. Cada tarefa deve ser granular o suficiente para ser estimada e atribuída individualmente.",
    ),
  deliverables: z
    .array(z.string().min(1).describe("Entregável específico com critério de conclusão implícito ou explícito."))
    .min(1)
    .describe(
      "Todas as entregas esperadas do projeto — artefatos, documentos, funcionalidades ou sistemas que serão produzidos.",
    ),
  milestones: z
    .array(z.string().min(1).describe("Marco específico com critério de atingimento claro."))
    .min(1)
    .describe(
      "Marcos e pontos de verificação do projeto. Inclua marcos de negócio e técnicos — datas ou condições de conclusão devem ser inferíveis do contexto.",
    ),
});
export type ProjectPlan = z.infer<typeof ProjectPlanSchema>;

export const ProjectScopeSchema = z.object({
  section_title: z.string().min(1).describe("Título da seção de escopo — representativo do conteúdo gerado."),
  content: z
    .string()
    .min(1)
    .describe(
      "Descrição completa e detalhada do escopo: contexto do projeto, objetivos gerais, abordagem adotada e critérios de sucesso. Deve ser suficientemente rica para orientar decisões de projeto.",
    ),
  in_scope: z
    .array(z.string().min(1).describe("Item de escopo específico e verificável."))
    .min(1)
    .describe(
      "Todos os itens explicitamente incluídos no escopo. Seja específico — evite itens genéricos que gerem dupla interpretação.",
    ),
  out_of_scope: z
    .array(z.string().min(1).describe("Item fora do escopo com justificativa brevemente integrada."))
    .min(1)
    .describe(
      "Todos os itens explicitamente excluídos do escopo. Inclua tudo que possa ser assumido como incluído mas não está — previne mal-entendidos futuros.",
    ),
  assumptions: z
    .array(z.string().min(1).describe("Premissa ou restrição específica com impacto no projeto."))
    .min(1)
    .describe(
      "Todas as premissas, dependências externas e restrições do projeto. Inclua premissas técnicas, de negócio, de recursos e de prazo.",
    ),
});
export type ProjectScope = z.infer<typeof ProjectScopeSchema>;

export const ProjectArchitectureSchema = z.object({
  section_title: z.string().min(1).describe("Título da seção de arquitetura."),
  content: z
    .string()
    .min(1)
    .describe(
      "Descrição completa da arquitetura: visão geral do sistema, padrões adotados, estrutura de camadas, estratégia de comunicação entre componentes e considerações de escalabilidade e segurança.",
    ),
  components: z
    .array(
      z.object({
        name: z.string().min(1).describe("Nome específico do componente."),
        description: z
          .string()
          .min(1)
          .describe(
            "Responsabilidade detalhada do componente: o que faz, o que não faz, com quem se comunica e quais contratos expõe.",
          ),
        technology: z
          .string()
          .min(1)
          .describe(
            "Tecnologia, framework ou linguagem utilizada — seja específico (ex: 'Node.js 20 com Fastify', não apenas 'backend').",
          ),
      }),
    )
    .min(1)
    .describe(
      "Todos os componentes da arquitetura. Inclua cada componente separadamente — não agrupe responsabilidades distintas.",
    ),
  decisions: z
    .array(z.string().min(1).describe("Decisão arquitetural com contexto, alternativas e justificativa."))
    .min(1)
    .describe(
      "Todas as decisões arquiteturais relevantes com justificativa. Inclua alternativas consideradas e motivo da escolha adotada.",
    ),
});
export type ProjectArchitecture = z.infer<typeof ProjectArchitectureSchema>;

export const BddSchema = z.object({
  features: z
    .array(
      z.object({
        name: z
          .string()
          .min(1)
          .describe("Nome da feature — descreva o comportamento de negócio, não a implementação técnica."),
        scenarios: z
          .array(
            z.object({
              title: z
                .string()
                .min(1)
                .describe("Título do cenário — deve identificar claramente o comportamento testado."),
              given: z
                .array(z.string().min(1).describe("Pré-condição específica e verificável."))
                .min(1)
                .describe(
                  "Pré-condições completas do cenário. Inclua todos os estados e contextos necessários para executar o teste.",
                ),
              when: z
                .array(z.string().min(1).describe("Ação específica executada pelo ator."))
                .min(1)
                .describe("Ações executadas no cenário. Descreva cada ação de forma atômica e sequencial."),
              then: z
                .array(z.string().min(1).describe("Resultado esperado específico e verificável."))
                .min(1)
                .describe("Resultados esperados verificáveis. Cada item deve ser assertivo e mensurável."),
            }),
          )
          .min(1)
          .describe(
            "Todos os cenários da feature, incluindo o caminho feliz e os principais casos alternativos e de erro.",
          ),
      }),
    )
    .min(1)
    .describe(
      "Lista de features com seus cenários BDD. Inclua todas as features relevantes — não agrupe comportamentos distintos.",
    ),
});
export type Bdd = z.infer<typeof BddSchema>;

export const EpicListSchema = z.object({
  epics: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        features: z.array(z.string().min(1)),
      }),
    )
    .min(1),
});
export type EpicList = z.infer<typeof EpicListSchema>;

export const StoryListSchema = z.object({
  user_stories: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().min(1),
        acceptanceCriteria: z.string().min(1),
        subtasks: z.array(z.string().min(1)),
      }),
    )
    .min(1),
});
export type StoryList = z.infer<typeof StoryListSchema>;

/** Nome e descrição da tool de cada passo (o que o modelo vê junto com o schema). */
export const OUTPUTS = {
  "sofia:starter:expand-prompt": {
    name: "expand_project_description",
    description:
      "Expande e melhora uma descrição de projeto. Todos os campos são obrigatórios — preencha com profundidade máxima. Evite funcionalidades genéricas ('CRUD básico', 'tela de login') sem contexto específico do projeto.",
    schema: ExpandedPromptSchema,
  },
  "sofia:starter:requirement-document": {
    name: "generate_requirements_section",
    description:
      "Gera seção completa do documento de requisitos funcionais e não funcionais. Todos os campos são obrigatórios — cada requisito deve ser único, específico, verificável e livre de ambiguidade.",
    schema: RequirementDocumentSchema,
  },
  "sofia:starter:project-plan": {
    name: "generate_project_plan_section",
    description:
      "Gera seção completa do plano de projeto. Todos os campos são obrigatórios — o plano deve ser suficientemente detalhado para orientar a execução sem necessidade de refinamento adicional.",
    schema: ProjectPlanSchema,
  },
  "sofia:starter:project-scope": {
    name: "generate_project_scope_section",
    description:
      "Gera seção completa do documento de escopo do projeto. Todos os campos são obrigatórios — o documento deve ser suficientemente detalhado para alinhar todas as partes envolvidas sem ambiguidade.",
    schema: ProjectScopeSchema,
  },
  "sofia:starter:project-architecture": {
    name: "generate_architecture_section",
    description:
      "Gera seção completa do documento de arquitetura de software. Todos os campos são obrigatórios — as decisões arquiteturais devem ser justificadas e os componentes descritos com responsabilidades claras.",
    schema: ProjectArchitectureSchema,
  },
  "sofia:starter:map-bdd": {
    name: "generate_bdd_scenarios",
    description:
      "Gera cenários BDD estruturados e completos. Cada cenário deve ser autocontido e executável — Given/When/Then devem cobrir o contexto completo sem depender de conhecimento implícito.",
    schema: BddSchema,
  },
  "sofia:starter:epic-map": { name: "create_epics", description: "Criação de épicos", schema: EpicListSchema },
  "sofia:starter:user-stories": {
    name: "create_user_stories",
    description: "Criação de histórias de usuário",
    schema: StoryListSchema,
  },
} as const;
