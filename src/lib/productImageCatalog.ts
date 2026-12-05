/**
 * Utilitário de Imagens de Produtos
 * Não atribui imagens automáticas; retorna apenas imagens reais cadastradas pelo usuário.
 */

export function resolveProductImage(item: {
  image?: string;
}): string {
  if (item.image && item.image.startsWith('http') && !item.image.includes('unsplash.com')) {
    return item.image;
  }
  return '';
}
