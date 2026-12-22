/** Leituras do grupo já baixado: saldos, obrigações e nomes. Funciona também sem internet. */
import { BedDouble, Beef, Beer, Car, CircleParking, Fuel, Gift, House, Landmark, PartyPopper, Ship, ShoppingCart, Tag, Ticket, Utensils } from 'lucide-react';
export interface Member { id: string; name: string; role: string; active: boolean; canAdd: boolean; canEditOwn: boolean; hasPix: boolean }
export type G = any;
export const CAT_ICON: Record<string, any> = { hospedagem: BedDouble, combustivel: Fuel, pedagios: Landmark, mercado: ShoppingCart, bebidas: Beer, restaurantes: Utensils, passeios: Ship, transporte: Car, estacionamento: CircleParking, ingressos: Ticket, carnes: Beef, decoracao: PartyPopper, espaco: House, outros: Gift };
export const catIcon = (slug?: string) => CAT_ICON[slug ?? ''] ?? Tag;
export const nameOf = (g: G, id: string) => (g.members as Member[]).find((m) => m.id === id)?.name ?? 'Alguém';
export const who = (g: G, id: string, me: string) => (id === me ? 'Você' : nameOf(g, id));
export const actives = (g: G): Member[] => g.members.filter((m: Member) => m.active);

export interface Debt { debtor: string; creditor: string; cents: number; pending: number; free: number }
export function debtsOf(g: G): Debt[] {
  const m = new Map<string, number>(), p = new Map<string, number>();
  for (const l of g.ledger) m.set(`${l.debtor}>${l.creditor}`, (m.get(`${l.debtor}>${l.creditor}`) ?? 0) + l.cents);
  for (const x of g.payments) if (x.status === 'aguardando') p.set(`${x.debtor}>${x.creditor}`, (p.get(`${x.debtor}>${x.creditor}`) ?? 0) + x.cents);
  return [...m].filter(([, c]) => c > 0).map(([k, cents]) => { const [debtor, creditor] = k.split('>'), pending = p.get(k) ?? 0; return { debtor, creditor, cents, pending, free: Math.max(0, cents - pending) }; });
}
export const totals = (ds: { debtor: string; creditor: string; cents: number }[], me: string) => {
  const owe = ds.filter((d) => d.debtor === me).reduce((a, d) => a + d.cents, 0), get = ds.filter((d) => d.creditor === me).reduce((a, d) => a + d.cents, 0);
  return { owe, get, net: get - owe };
};
export function spending(g: G) {
  const live = g.expenses.filter((e: any) => e.status === 'ativa'), gross = live.filter((e: any) => e.kind === 'despesa').reduce((a: number, e: any) => a + e.cents, 0), refunds = live.filter((e: any) => e.kind === 'reembolso').reduce((a: number, e: any) => a + e.cents, 0);
  const cat = new Map<string, number>(), paid = new Map<string, number>(), used = new Map<string, number>();
  for (const e of live) {
    const s = e.kind === 'reembolso' ? -1 : 1;
    cat.set(e.categoryId, (cat.get(e.categoryId) ?? 0) + s * e.cents); paid.set(e.payerId, (paid.get(e.payerId) ?? 0) + s * e.cents);
    for (const x of e.shares) used.set(x.userId, (used.get(x.userId) ?? 0) + s * x.cents);
  }
  return { gross, refunds, net: gross - refunds, cat, paid, used };
}
/** Previsto x realizado. Item já comprado sai da previsão da lista e conta só como gasto. */
export function budgetView(g: G) {
  const s = spending(g), plan = new Map<string, number>(g.budget.map((b: any) => [b.categoryId, b.cents])), todo = new Map<string, number>();
  for (const i of g.shopping) if (!i.expenseId && i.estCents) { const k = i.categoryId ?? 'sem'; todo.set(k, (todo.get(k) ?? 0) + i.estCents); }
  const rows = g.categories.map((c: any) => ({ id: c.id, slug: c.slug, name: c.name, active: c.active, plan: plan.get(c.id) ?? 0, real: s.cat.get(c.id) ?? 0, todo: todo.get(c.id) ?? 0 }));
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  return { rows, plan: sum(plan), real: s.net, todo: sum(todo) };
}
let prefill: any = null;
export const setPrefill = (p: any) => { prefill = p; };
export const takePrefill = () => { const p = prefill; prefill = null; return p; };
