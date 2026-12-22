import { allocate, brl } from './money.ts';

export type SplitInput =
  | { mode: 'igual'; ids: string[] }
  | { mode: 'valores'; values: Record<string, number> }
  | { mode: 'porcentagem'; bps: Record<string, number> } // 100% = 10000
  | { mode: 'consumo'; items: { name: string; cents: number; ids: string[] }[]; proporcional?: boolean }
  | { mode: 'noites'; nights: Record<string, number> };

export type SplitMode = SplitInput['mode'];
export interface Share { userId: string; cents: number }
export type SplitResult = { ok: true; shares: Share[] } | { ok: false; error: string; diff?: number };

export const MODE_LABEL: Record<SplitMode, string> = {
  igual: 'Partes iguais', valores: 'Valores', porcentagem: 'Porcentagem', consumo: 'Por consumo', noites: 'Por noites',
};
const pct = (bp: number) => (bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
const isInt = (n: unknown): n is number => Number.isSafeInteger(n);

/** Junta pessoas de vários subgrupos sem repetir ninguém. */
export const unionIds = (...lists: string[][]) => [...new Set(lists.flat())];

/**
 * Calcula as cotas. `order` é a ordem de entrada no grupo: define quem recebe
 * o centavo restante em empate e deixa o resultado igual em qualquer aparelho.
 */
export function computeSplit(total: number, input: SplitInput, order: string[]): SplitResult {
  if (!isInt(total) || total <= 0) return { ok: false, error: 'Informe um valor maior que zero.' };
  const known = new Set(order);
  const sorted = (ids: string[]) => order.filter((id) => ids.includes(id));
  const bad = (ids: string[]) => ids.some((id) => !known.has(id));
  const done = (ids: string[], cents: number[]): SplitResult => {
    const shares = ids.map((userId, i) => ({ userId, cents: cents[i] })).filter((s) => s.cents > 0);
    if (!shares.length) return { ok: false, error: 'Escolha quem participa.' };
    const sum = shares.reduce((a, s) => a + s.cents, 0);
    if (sum !== total) return { ok: false, error: 'A soma das cotas não fecha com o total.', diff: total - sum };
    return { ok: true, shares };
  };
  const NOT_MEMBER = 'Há alguém na divisão que não faz parte do grupo.';

  switch (input.mode) {
    case 'igual': {
      if (bad(input.ids)) return { ok: false, error: NOT_MEMBER };
      const ids = sorted(unionIds(input.ids));
      if (!ids.length) return { ok: false, error: 'Escolha quem participa.' };
      return done(ids, allocate(total, ids.map(() => 1)));
    }
    case 'valores': {
      const keys = Object.keys(input.values);
      if (bad(keys)) return { ok: false, error: NOT_MEMBER };
      const ids = sorted(keys);
      const vals = ids.map((id) => input.values[id]);
      if (vals.some((v) => !isInt(v) || v < 0)) return { ok: false, error: 'Há um valor inválido na divisão.' };
      const diff = total - vals.reduce((a, b) => a + b, 0);
      if (diff) return { ok: false, diff, error: diff > 0 ? `Faltam ${brl(diff)} para fechar o total.` : `Passou ${brl(-diff)} do total.` };
      return done(ids, vals);
    }
    case 'porcentagem': {
      const keys = Object.keys(input.bps);
      if (bad(keys)) return { ok: false, error: NOT_MEMBER };
      const ids = sorted(keys);
      const w = ids.map((id) => input.bps[id]);
      if (w.some((v) => !isInt(v) || v < 0)) return { ok: false, error: 'Há uma porcentagem inválida.' };
      const sum = w.reduce((a, b) => a + b, 0);
      if (sum !== 10000) return { ok: false, diff: 10000 - sum, error: `As porcentagens somam ${pct(sum)}. Precisam somar 100%.` };
      return done(ids, allocate(total, w));
    }
    case 'noites': {
      const keys = Object.keys(input.nights);
      if (bad(keys)) return { ok: false, error: NOT_MEMBER };
      const ids = sorted(keys);
      const w = ids.map((id) => input.nights[id]);
      if (w.some((v) => !isInt(v) || v < 0 || v > 3650)) return { ok: false, error: 'Há um número de noites inválido.' };
      if (!w.some((v) => v > 0)) return { ok: false, error: 'Informe pelo menos uma noite.' };
      return done(ids, allocate(total, w));
    }
    case 'consumo': {
      if (!input.items.length) return { ok: false, error: 'Adicione pelo menos um item.' };
      const acc = new Map<string, number>();
      let sum = 0;
      for (const it of input.items) {
        if (!isInt(it.cents) || it.cents <= 0) return { ok: false, error: `Informe o valor de "${it.name || 'item'}".` };
        if (bad(it.ids)) return { ok: false, error: NOT_MEMBER };
        const ids = sorted(unionIds(it.ids));
        if (!ids.length) return { ok: false, error: `Diga quem consumiu "${it.name || 'item'}".` };
        allocate(it.cents, ids.map(() => 1)).forEach((c, i) => acc.set(ids[i], (acc.get(ids[i]) ?? 0) + c));
        sum += it.cents;
      }
      const ids = sorted([...acc.keys()]);
      const base = ids.map((id) => acc.get(id)!);
      const diff = total - sum;
      if (diff > 0 && input.proporcional) {
        const extra = allocate(diff, base);
        return done(ids, base.map((b, i) => b + extra[i]));
      }
      if (diff) return { ok: false, diff, error: diff > 0 ? `Faltam ${brl(diff)} para fechar o total.` : `Os itens passam ${brl(-diff)} do total.` };
      return done(ids, base);
    }
    default:
      return { ok: false, error: 'Regra de divisão desconhecida.' };
  }
}
