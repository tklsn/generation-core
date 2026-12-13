/**
 * Exemplos resolvidos de cada pergunta, de outro assunto que o do projeto (o modelo copia o que vê).
 * O tamanho da lista no exemplo é o que o modelo imita: exemplo longo rende lista longa.
 * Itens de exemplo específicos do assunto dele (nada genérico como "Relatórios"), pois repetição do exemplo é descartada.
 */

/** Exemplo resolvido: [pergunta, resposta]. */
export type Shot = [string, string];

const list = (...items: string[]) => items.map((item, i) => `${i + 1}. ${item}`).join("\n");

export const SHOTS = {
  features: [
    [
      "SIS: sistema de biblioteca. ÁREA: Empréstimos. LISTAR: funcionalidades. MÍNIMO: 3.",
      list(
        "Empréstimo com leitura de código de barras",
        "Aviso de atraso por e-mail",
        "Renovação pela internet",
        "Comprovante de devolução",
        "Bloqueio de leitor com pendência",
        "Fila de espera por exemplar",
      ),
    ],
  ],
  feature: [
    [
      "SIS: app de academia. FUNÇÃO: Montagem de treinos. DESCREVER: 2 frases.",
      "O instrutor monta uma ficha com exercícios, séries e cargas para cada aluno. O aluno consulta a ficha no celular e marca o que já fez.",
    ],
  ],
  overview: [
    [
      "SIS: app de academia. DESCREVER: 3 frases.",
      "O app ajuda alunos a seguir o treino e acompanhar a evolução física. Instrutores montam fichas e veem quem está faltando. A academia reduz desistências e organiza as mensalidades.",
    ],
  ],
  flows: [
    [
      "SIS: app de academia. LISTAR: fluxos do usuário, com passos. MÍNIMO: 4.",
      list(
        "O aluno abre o app, escolhe o treino do dia e marca cada exercício feito",
        "O instrutor busca o aluno, monta a ficha e salva",
        "O aluno vê a mensalidade, escolhe o cartão e paga",
        "O aluno escolhe uma aula, reserva a vaga e recebe a confirmação",
      ),
    ],
  ],
  suggestions: [
    [
      "SIS: app de academia. LISTAR: melhorias. MÍNIMO: 4.",
      list(
        "Integrar com relógios para registrar batimentos",
        "Permitir treino sem internet",
        "Mostrar vídeo de cada exercício",
        "Dar medalhas por semanas seguidas de treino",
      ),
    ],
  ],
  quality: [
    [
      "SIS: app de academia. LISTAR: requisitos de qualidade. MÍNIMO: 5.",
      list(
        "A tela de treino abre em menos de 2 segundos",
        "As senhas são guardadas com criptografia",
        "O app funciona sem internet",
        "O texto é legível em telas pequenas",
        "O sistema fica disponível 99% do tempo",
      ),
    ],
  ],
  tasks: [
    [
      "SIS: app de academia. LISTAR: tarefas de desenvolvimento. MÍNIMO: 8.",
      list(
        "Desenhar as telas de treino",
        "Criar o banco de dados de alunos",
        "Programar o login",
        "Programar a ficha de treino",
        "Integrar o pagamento de mensalidades",
        "Criar os lembretes",
        "Testar em celulares Android e iOS",
        "Publicar nas lojas de aplicativos",
      ),
    ],
  ],
  deliverables: [
    [
      "SIS: um projeto de app de academia. LISTAR: entregas. MÍNIMO: 5.",
      list(
        "Protótipo das telas",
        "Aplicativo para Android",
        "Painel do instrutor",
        "Manual de uso",
        "Relatório de testes",
      ),
    ],
  ],
  milestones: [
    [
      "SIS: um projeto de app de academia. LISTAR: marcos. MÍNIMO: 4.",
      list(
        "Protótipo aprovado pela academia",
        "Primeira versão com ficha de treino",
        "Teste com 20 alunos",
        "Lançamento nas lojas",
      ),
    ],
  ],
  outOfScope: [
    [
      "SIS: app de academia. LISTAR: itens fora da versão 1. MÍNIMO: 4.",
      list("Venda de suplementos", "Aulas ao vivo por vídeo", "Rede social entre alunos", "Controle das catracas"),
    ],
  ],
  assumptions: [
    [
      "SIS: um projeto de app de academia. LISTAR: premissas. MÍNIMO: 4.",
      list(
        "Os alunos têm celular com internet",
        "A academia informa a lista de exercícios",
        "O pagamento usa um serviço já contratado",
        "Há um instrutor disponível para testar",
      ),
    ],
  ],
  components: [
    [
      "SIS: app de academia. LISTAR: partes técnicas. MÍNIMO: 4.",
      list("Aplicativo do aluno", "Servidor de treinos", "Banco de dados", "Serviço de notificações"),
    ],
  ],
  component: [
    [
      "SIS: app de academia. parte: Serviço de notificações. FINALIDADE: 1 frase.",
      "Envia lembretes de treino e avisos de mensalidade para o celular do aluno.",
    ],
  ],
  decisions: [
    [
      "SIS: app de academia. LISTAR: decisões técnicas, com o motivo. MÍNIMO: 3.",
      list(
        "Usar um só código para Android e iOS, para reduzir custo",
        "Guardar o treino no celular, para funcionar sem internet",
        "Usar um banco relacional, porque alunos e fichas se relacionam",
      ),
    ],
  ],
  areas: [
    [
      "SIS: sistema de biblioteca. LISTAR: áreas. MÍNIMO: 5.",
      list(
        "Acervo",
        "Empréstimos",
        "Leitores",
        "Multas",
        "Reservas",
        "Catálogo de livros",
        "Bibliotecários",
        "Doações de livros",
        "Clube de leitura",
      ),
    ],
    [
      "SIS: app de academia. LISTAR: áreas. MÍNIMO: 5.",
      list(
        "Alunos",
        "Treinos",
        "Mensalidades",
        "Agenda de aulas",
        "Evolução física",
        "Instrutores",
        "Aparelhos",
        "Avaliação física",
        "Loja de suplementos",
      ),
    ],
  ],
  area: [
    [
      "SIS: app de academia. área: Treinos. FINALIDADE: 2 frases.",
      "Reúne as fichas de exercícios de cada aluno. O aluno segue o treino do dia e o instrutor acompanha o que foi feito.",
    ],
  ],
  actions: [
    [
      "SIS: app de academia. ÁREA: Treinos. LISTAR: ações do usuário. MÍNIMO: 3.",
      list(
        "Abre o treino do dia",
        "Marca um exercício como feito",
        "Troca um exercício por outro",
        "Registra a carga usada",
        "Assiste ao vídeo do exercício",
      ),
    ],
  ],
  result: [
    [
      "SIS: sistema de biblioteca. AÇÃO: Reserva um livro. RESULTADO NA TELA: 1 frase.",
      "O livro aparece na lista de reservas do leitor, com a data prevista para retirada.",
    ],
  ],
  wishes: [
    [
      "SIS: app de academia. ÁREA: Treinos. LISTAR: desejos do usuário. MÍNIMO: 5.",
      list(
        "Quero ver meu treino do dia",
        "Quero marcar os exercícios que concluí",
        "Quero registrar a carga usada",
        "Quero trocar um exercício por outro",
        "Quero receber lembrete de treino",
        "Quero ver o vídeo de cada exercício",
        "Quero comparar minha carga com a do mês passado",
      ),
    ],
  ],
  criteria: [
    [
      "SIS: sistema de biblioteca. PEDIDO: Quero reservar um livro. LISTAR: critérios. MÍNIMO: 3.",
      list(
        "O livro reservado aparece na lista do leitor",
        "Um livro já reservado não pode ser reservado de novo",
        "O leitor recebe um e-mail quando o livro chega",
      ),
    ],
    [
      "SIS: app de restaurante. PEDIDO: Quero ver o cardápio do dia. LISTAR: critérios. MÍNIMO: 3.",
      list(
        "Cada prato mostra o preço",
        "Pratos esgotados não podem ser pedidos",
        "O cardápio muda conforme o dia da semana",
      ),
    ],
  ],
  subtasks: [
    [
      "SIS: app de academia. PEDIDO: Quero marcar os exercícios que concluí. LISTAR: tarefas de programação. MÍNIMO: 3.",
      list("Criar o botão de concluir", "Salvar a marcação no banco", "Mostrar o exercício riscado"),
    ],
    [
      "SIS: app de restaurante. PEDIDO: Quero ver o cardápio do dia. LISTAR: tarefas de programação. MÍNIMO: 3.",
      list("Criar a tela do cardápio", "Buscar os pratos do dia no servidor", "Marcar os pratos esgotados"),
    ],
  ],
} satisfies Record<string, Shot[]>;

export type Topic = keyof typeof SHOTS;
