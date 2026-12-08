/**
 * Ferramentas do Assistente da Loja, executadas no navegador sobre os dados do
 * StoreContext (já carregados do Firebase). Todas são somente leitura.
 * As definições (nome e parâmetros) ficam em netlify/functions/assistente.mts.
 */
import type { Product, Sale, PaymentMethod } from '../types';
import { isoToLocalDateKey } from './dateUtils';

export interface AssistantData {
  products: Product[];
  sales: Sale[];
}

const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  money: 'Dinheiro',
  credit_card: 'Cartão de crédito',
  debit_card: 'Cartão de débito',
  pix: 'PIX',
  promissory_note: 'Crediário / Promissória',
  servipa: 'Servipa',
};

const normalize = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

const round2 = (n: number) => Math.round(n * 100) / 100;

const totalStock = (p: Product) => (p.variants || []).reduce((sum, v) => sum + (Number(v.stock) || 0), 0);

function productHaystack(p: Product): string {
  return normalize(
    [p.name, p.brand, p.model, p.sku, p.mainEan, p.category, p.department, p.gender, p.collection, p.material]
      .concat((p.variants || []).map(v => v.ean))
      .join(' '),
  );
}

function buscarProdutos(data: AssistantData, input: any) {
  const termo = normalize(input?.termo);
  const departamento = String(input?.departamento || 'Todos');
  const somenteComEstoque = Boolean(input?.somente_com_estoque);
  const palavras = termo.split(/\s+/).filter(Boolean);

  const encontrados = data.products.filter(p => {
    if (departamento !== 'Todos' && p.department !== departamento) return false;
    if (somenteComEstoque && totalStock(p) <= 0) return false;
    if (palavras.length === 0) return true;
    const hay = productHaystack(p);
    return palavras.every(w => hay.includes(w));
  });

  return {
    total_encontrado: encontrados.length,
    mostrando: Math.min(encontrados.length, 30),
    produtos: encontrados.slice(0, 30).map(p => ({
      id: p.id,
      sku: p.sku,
      nome: p.name,
      marca: p.brand,
      modelo: p.model,
      departamento: p.department,
      categoria: p.category,
      genero: p.gender,
      preco: p.salePrice,
      preco_promocional: p.promoPrice || null,
      estoque_total: totalStock(p),
      tamanhos_com_estoque: Array.from(
        new Set((p.variants || []).filter(v => v.stock > 0).map(v => String(v.size))),
      ),
    })),
  };
}

function detalharEstoque(data: AssistantData, input: any) {
  const alvo = normalize(input?.produto);
  if (!alvo) return { erro: 'Informe o produto.' };

  const exato = data.products.find(
    p =>
      normalize(p.id) === alvo ||
      normalize(p.sku) === alvo ||
      normalize(p.mainEan) === alvo ||
      (p.variants || []).some(v => normalize(v.ean) === alvo),
  );
  const candidatos = exato
    ? [exato]
    : data.products.filter(p => {
        const hay = productHaystack(p);
        return alvo.split(/\s+/).every(w => hay.includes(w));
      });

  if (candidatos.length === 0) return { erro: 'Nenhum produto encontrado com esse nome ou código.' };
  if (candidatos.length > 1) {
    return {
      aviso: 'Mais de um produto corresponde. Peça para escolher um ou chame de novo com o SKU.',
      opcoes: candidatos.slice(0, 15).map(p => ({ sku: p.sku, nome: p.name, marca: p.brand })),
    };
  }

  const p = candidatos[0];
  return {
    sku: p.sku,
    nome: p.name,
    marca: p.brand,
    preco: p.salePrice,
    preco_promocional: p.promoPrice || null,
    estoque_total: totalStock(p),
    grade: (p.variants || []).map(v => ({
      cor: v.color,
      tamanho: v.size,
      estoque: v.stock,
      estoque_minimo: v.minStock,
      prateleira: v.shelfLocation || null,
    })),
  };
}

function estoqueBaixo(data: AssistantData) {
  const itens = data.products.flatMap(p =>
    (p.variants || [])
      .filter(v => Number(v.stock) <= Number(v.minStock || 0))
      .map(v => ({
        sku: p.sku,
        produto: p.name,
        marca: p.brand,
        cor: v.color,
        tamanho: v.size,
        estoque: v.stock,
        estoque_minimo: v.minStock,
      })),
  );
  itens.sort((a, b) => a.estoque - a.estoque_minimo - (b.estoque - b.estoque_minimo));
  return { total_variacoes: itens.length, mostrando: Math.min(itens.length, 60), itens: itens.slice(0, 60) };
}

function resumoVendas(data: AssistantData, input: any) {
  const inicio = String(input?.data_inicio || '');
  const fim = String(input?.data_fim || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim)) {
    return { erro: 'Datas devem estar no formato AAAA-MM-DD.' };
  }

  const vendas = data.sales.filter(s => {
    if (s.status === 'cancelled') return false;
    const dia = isoToLocalDateKey(s.createdAt);
    return dia >= inicio && dia <= fim;
  });

  const porPagamento: Record<string, { vendas: number; total: number }> = {};
  const porProduto: Record<string, { produto: string; marca: string; quantidade: number; total: number }> = {};
  let faturamento = 0;
  let descontos = 0;

  for (const s of vendas) {
    faturamento += Number(s.total) || 0;
    descontos += Number(s.discount) || 0;
    const forma = PAYMENT_LABELS[s.paymentMethod] || s.paymentMethod;
    porPagamento[forma] ??= { vendas: 0, total: 0 };
    porPagamento[forma].vendas += 1;
    porPagamento[forma].total += Number(s.total) || 0;

    for (const item of s.items || []) {
      const chave = item.productId || item.productName;
      porProduto[chave] ??= { produto: item.productName, marca: item.brand, quantidade: 0, total: 0 };
      porProduto[chave].quantidade += Number(item.quantity) || 0;
      porProduto[chave].total += Number(item.total) || 0;
    }
  }

  return {
    periodo: { inicio, fim },
    quantidade_vendas: vendas.length,
    faturamento: round2(faturamento),
    descontos_concedidos: round2(descontos),
    ticket_medio: vendas.length ? round2(faturamento / vendas.length) : 0,
    por_forma_de_pagamento: Object.entries(porPagamento).map(([forma, v]) => ({
      forma,
      vendas: v.vendas,
      total: round2(v.total),
    })),
    produtos_mais_vendidos: Object.values(porProduto)
      .sort((a, b) => b.quantidade - a.quantidade)
      .slice(0, 10)
      .map(p => ({ ...p, total: round2(p.total) })),
  };
}

/** Executa uma ferramenta pelo nome e devolve o resultado em texto (JSON). */
export function runAssistantTool(name: string, input: unknown, data: AssistantData): { content: string; isError: boolean } {
  try {
    let result: unknown;
    switch (name) {
      case 'buscar_produtos':
        result = buscarProdutos(data, input);
        break;
      case 'detalhar_estoque':
        result = detalharEstoque(data, input);
        break;
      case 'estoque_baixo':
        result = estoqueBaixo(data);
        break;
      case 'resumo_vendas':
        result = resumoVendas(data, input);
        break;
      default:
        return { content: `Ferramenta desconhecida: ${name}`, isError: true };
    }
    return { content: JSON.stringify(result), isError: false };
  } catch (err) {
    return { content: `Erro ao executar ${name}: ${(err as Error).message}`, isError: true };
  }
}

export const TOOL_PROGRESS_LABELS: Record<string, string> = {
  buscar_produtos: 'Buscando produtos...',
  detalhar_estoque: 'Conferindo a grade de estoque...',
  estoque_baixo: 'Verificando estoque baixo...',
  resumo_vendas: 'Somando as vendas...',
};
