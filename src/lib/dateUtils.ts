/**
 * Datas no fuso horário local da loja (navegador), no formato YYYY-MM-DD.
 *
 * Não use `toISOString().split('T')[0]` para "hoje": ele devolve a data em UTC,
 * e no Brasil (UTC-3) vendas feitas depois das 21h cairiam no dia seguinte.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** Data local (YYYY-MM-DD) de um Date. Sem argumento, devolve hoje. */
export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Data local (YYYY-MM-DD) de um timestamp ISO, como o `createdAt` das vendas. */
export function isoToLocalDateKey(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? (iso || '').substring(0, 10) : localDateKey(d);
}

/** Mês local (YYYY-MM) de um timestamp ISO. */
export function isoToLocalMonthKey(iso: string): string {
  return isoToLocalDateKey(iso).substring(0, 7);
}
