/** Todo dinheiro no Quites é um inteiro de centavos. Nada de ponto flutuante. */
export const MAX_CENTS = 1_000_000_000; // R$ 10 milhões por lançamento

const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (cents: number) => fmt.format(cents / 100).replace(/\u00a0/g, ' ');

/** "1.234,56", "1234.5", "R$ 12" => centavos. Retorna null se não for um valor. */
export function parseBRL(input: string): number | null {
  let s = input.replace(/[R$\s\u00a0]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const m = /^(\d{1,9})(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
}

/** Centavos => "1.234,56" (para preencher campos). */
export const centsToInput = (c: number) =>
  (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Divisão inteira arredondando metade para cima. */
export const divRound = (a: bigint, b: bigint) => (2n * a + b) / (2n * b);

/**
 * Reparte `total` centavos conforme pesos inteiros, pelo método do maior resto.
 * Cada um recebe a parte inteira; os centavos que sobram vão, um a um, para quem
 * tem a maior fração. Empate: vale a ordem da lista (ordem de entrada no grupo).
 * A soma do resultado é SEMPRE igual ao total.
 */
export function allocate(total: number, weights: number[]): number[] {
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('total inválido');
  if (weights.some((w) => !Number.isSafeInteger(w) || w < 0)) throw new Error('peso inválido');
  const sum = weights.reduce((a, w) => a + BigInt(w), 0n);
  if (sum === 0n) {
    if (total === 0) return weights.map(() => 0);
    throw new Error('pesos somam zero');
  }
  const T = BigInt(total);
  const parts = weights.map((w, i) => {
    const n = T * BigInt(w);
    return { i, base: Number(n / sum), rest: n % sum };
  });
  let left = total - parts.reduce((a, p) => a + p.base, 0);
  const out = parts.map((p) => p.base);
  for (const p of [...parts].sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1))) {
    if (left <= 0) break;
    out[p.i] += 1;
    left -= 1;
  }
  return out;
}

export const ROUNDING_RULE =
  'Os centavos que sobram vão, um a um, para quem ficou com a maior fração. Em empate, segue a ordem de entrada no grupo.';
