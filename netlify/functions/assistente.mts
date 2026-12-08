/**
 * Assistente da Loja — Netlify Function.
 *
 * Esta função só guarda a chave da API da Anthropic e faz UMA chamada ao Claude
 * por requisição. O laço de ferramentas roda no navegador (StoreAssistant.tsx),
 * que executa as consultas sobre os dados já carregados do Firebase. Assim cada
 * requisição é curta (cabe no tempo limite das funções do Netlify) e o servidor
 * não precisa de acesso ao banco.
 *
 * Variáveis de ambiente (Netlify > Site configuration > Environment variables):
 *   ANTHROPIC_API_KEY  — chave da API (console.anthropic.com)
 *   ASSISTENTE_SENHA   — senha que a equipe digita para usar o assistente
 */
import Anthropic from '@anthropic-ai/sdk';

let client: Anthropic | null = null;

const MAX_MESSAGES = 120;

const DEPARTAMENTOS = ['Todos', 'Calçados', 'Roupas', 'Acessórios', 'Perfumes'];

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'buscar_produtos',
    description:
      'Busca produtos do catálogo por nome, marca, modelo, SKU, EAN ou categoria. Retorna preço, estoque total e tamanhos disponíveis de até 30 produtos. Use termo vazio para listar todos do departamento.',
    input_schema: {
      type: 'object',
      properties: {
        termo: { type: 'string', description: 'Texto a buscar. Pode ser vazio.' },
        departamento: { type: 'string', enum: DEPARTAMENTOS },
        somente_com_estoque: {
          type: 'boolean',
          description: 'true para mostrar só produtos com pelo menos 1 unidade em estoque.',
        },
      },
      required: ['termo', 'departamento', 'somente_com_estoque'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'detalhar_estoque',
    description:
      'Mostra a grade completa de um produto: cada cor e tamanho com quantidade em estoque, estoque mínimo e localização na prateleira. Aceita id, SKU, EAN ou nome do produto.',
    input_schema: {
      type: 'object',
      properties: {
        produto: { type: 'string', description: 'id, SKU, EAN ou nome do produto.' },
      },
      required: ['produto'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'estoque_baixo',
    description:
      'Lista as variações (cor/tamanho) com estoque igual ou abaixo do mínimo cadastrado, das mais críticas para as menos críticas.',
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'resumo_vendas',
    description:
      'Resumo das vendas de um período (datas inclusivas, formato AAAA-MM-DD, fuso da loja): quantidade de vendas, faturamento, descontos, ticket médio, total por forma de pagamento e produtos mais vendidos. Vendas canceladas não entram. O sistema só tem vendas a partir de 2026-12-01.',
    input_schema: {
      type: 'object',
      properties: {
        data_inicio: { type: 'string', description: 'AAAA-MM-DD' },
        data_fim: { type: 'string', description: 'AAAA-MM-DD' },
      },
      required: ['data_inicio', 'data_fim'],
      additionalProperties: false,
    },
    strict: true,
  },
];

function todayInStore(): string {
  // en-CA formata como AAAA-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

function buildSystemPrompt(): string {
  return `Você é o assistente interno da Planeta Calçados QB, loja de calçados, roupas, acessórios e perfumes em Quatro Barras - PR. Quem conversa com você é o dono ou um funcionário da loja, pelo painel administrativo.

Hoje é ${todayInStore()}.

Como trabalhar:
- Responda sempre em português do Brasil, de forma curta e direta, como um colega de loja experiente.
- Para qualquer pergunta sobre produtos, preços, estoque, tamanhos ou vendas, consulte as ferramentas antes de responder. Nunca invente produtos, quantidades ou valores.
- Se a busca não encontrar nada, tente outro termo (marca, modelo, categoria) antes de dizer que não tem.
- Valores em reais no formato R$ 1.234,56. Datas no formato DD/MM/AAAA.
- Escreva em texto simples. Para listas, use linhas começando com "- ". Não use tabelas nem negrito.
- Você só consulta dados; não consegue alterar estoque, preços ou vendas. Se pedirem uma alteração, diga em qual aba do painel isso é feito (Vendas/PDV, Estoque, Cadastros, Devedores, Financeiro).
- Para sugestões de reposição ou de promoção, baseie-se no estoque baixo e nas vendas do período, e deixe claro que é uma sugestão.`;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return json({ erro: 'Método não permitido.' }, 405);
  }

  const expectedPassword = process.env.ASSISTENTE_SENHA;
  if (!expectedPassword || !process.env.ANTHROPIC_API_KEY) {
    return json(
      { erro: 'Assistente não configurado no servidor (faltam ANTHROPIC_API_KEY ou ASSISTENTE_SENHA).' },
      500,
    );
  }
  if (req.headers.get('x-assistente-senha') !== expectedPassword) {
    return json({ erro: 'Senha do assistente inválida.' }, 401);
  }

  let messages: Anthropic.Beta.BetaMessageParam[];
  try {
    const body = await req.json();
    messages = body?.messages;
  } catch {
    return json({ erro: 'Requisição inválida.' }, 400);
  }
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    return json({ erro: 'Conversa inválida ou longa demais. Comece uma nova conversa.' }, 400);
  }

  try {
    client ??= new Anthropic();
    const response = await client.beta.messages.create({
      // Haiku 5.5: rápido e barato (US$ 0,10 / 0,50 por milhão de tokens de entrada/saída)
      // e suficiente para consultas de estoque e vendas. Para mais qualidade em pedidos
      // complexos, troque por 'claude-sonnet-5-5' ou 'claude-opus-5-5'.
      // O Haiku não tem troca automática de modelo quando recusa; a tela já avisa nesse caso.
      model: 'claude-haiku-5-5',
      max_tokens: 8000,
      // Perguntas de balcão: esforço baixo deixa as respostas rápidas e baratas.
      output_config: { effort: 'low' },
      cache_control: { type: 'ephemeral' },
      system: buildSystemPrompt(),
      tools: TOOLS,
      messages,
    });

    return json({ content: response.content, stop_reason: response.stop_reason });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return json({ erro: 'Chave da API da Anthropic inválida no servidor.' }, 500);
    }
    if (error instanceof Anthropic.RateLimitError) {
      return json({ erro: 'Muitas perguntas seguidas. Aguarde alguns segundos e tente de novo.' }, 429);
    }
    if (error instanceof Anthropic.BadRequestError) {
      console.error('Assistente - requisição recusada:', error.message);
      return json({ erro: 'A conversa ficou inválida. Comece uma nova conversa.' }, 400);
    }
    if (error instanceof Anthropic.APIError) {
      console.error(`Assistente - erro da API ${error.status}:`, error.message);
      return json({ erro: 'O serviço de IA está indisponível no momento. Tente novamente.' }, 502);
    }
    console.error('Assistente - erro inesperado:', error);
    return json({ erro: 'Erro inesperado no assistente.' }, 500);
  }
};
