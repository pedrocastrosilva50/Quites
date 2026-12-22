/**
 * Motor do simulador de viagem. A IA só preenche esta estrutura; quem faz conta é
 * este arquivo. Uma simulação nunca cria dívida: nada aqui toca no livro de obrigações.
 */
import { allocate } from './money.ts';
import { carCost } from './plan.ts';

export type Origin = 'informado' | 'pesquisado' | 'hipotese';
export type Basis = 'grupo' | 'pessoa' | 'pessoa_noite' | 'pessoa_dia';
export interface Traveler { id: string; name: string; nights: number; car: string | null }
export interface Source { url: string; title: string; consultedAt: string }
export interface EstItem {
  id: string; name: string; category: string; basis: Basis; qty: number;
  low: number | null; likely: number | null; high: number | null; // centavos por unidade
  who: 'todos' | string[]; split?: 'igual' | 'noites';
  origin: Origin; source?: Source | null; place?: string; period?: string; unit?: string; note?: string;
  otherDate?: boolean; includedIn?: string | null; off?: boolean;
}
export interface EstCar {
  id: string; name: string; distM: number; includesReturn: boolean; kmlMil: number;
  priceMil: number | null; tollOut: number | null; tollBack: number | null;
  origin: Origin; source?: Source | null; note?: string;
}
export interface Estimate { title: string; days: number; travelers: Traveler[]; cars: EstCar[]; items: EstItem[]; premises: string[] }

export interface Line {
  id: string; name: string; category: string; kind: 'fixo' | 'variavel'; status: 'ok' | 'lacuna' | 'incluido' | 'fora';
  low: number; likely: number; high: number; perTraveler: Record<string, number>; formula: string; origin: Origin; source?: Source | null;
}
export interface EstResult {
  lines: Line[]; low: number; likely: number; high: number;
  perTraveler: { id: string; name: string; likely: number; low: number; high: number }[];
  byCategory: { category: string; likely: number }[];
  gaps: string[]; outside: Line[]; warnings: string[]; fixed: number; variable: number;
}

export const BASIS_LABEL: Record<Basis, string> = {
  grupo: 'total do grupo', pessoa: 'por pessoa', pessoa_noite: 'por pessoa por noite', pessoa_dia: 'por pessoa por dia',
};
const times = (unit: number, qty: number, mult: number) => Math.round((unit * Math.round(qty * 1000) * mult) / 1000);

export function calcEstimate(e: Estimate): EstResult {
  const lines: Line[] = [];
  const gaps: string[] = [];
  const warnings: string[] = [];
  const T = e.travelers;
  const low = new Map<string, number>(), mid = new Map<string, number>(), high = new Map<string, number>();
  const add = (m: Map<string, number>, id: string, c: number) => m.set(id, (m.get(id) ?? 0) + c);

  for (const it of e.items) {
    const who = it.who === 'todos' ? T : T.filter((t) => it.who.includes(t.id));
    const nights = who.reduce((a, t) => a + t.nights, 0);
    const mult = it.basis === 'grupo' ? 1 : it.basis === 'pessoa' ? who.length : it.basis === 'pessoa_noite' ? nights
      : who.reduce((a, t) => a + (t.nights ? t.nights + 1 : e.days), 0);
    const parent = it.includedIn ? e.items.find((x) => x.id === it.includedIn && x.id !== it.id && !x.off) : null;
    const status: Line['status'] = it.off ? 'fora' : parent ? 'incluido' : it.likely === null || !who.length ? 'lacuna' : 'ok';
    const v = it.likely ?? 0;
    const tot = { low: times(it.low ?? v, it.qty, mult), likely: times(v, it.qty, mult), high: times(it.high ?? v, it.qty, mult) };
    if (tot.low > tot.likely) tot.low = tot.likely;
    if (tot.high < tot.likely) tot.high = tot.likely;
    const q = it.qty.toLocaleString('pt-BR');
    const line: Line = {
      id: it.id, name: it.name, category: it.category, kind: it.basis === 'grupo' ? 'fixo' : 'variavel', status, ...tot, perTraveler: {},
      origin: it.origin, source: it.source,
      formula: it.basis === 'grupo' ? (it.qty === 1 ? `Custo fixo dividido por ${who.length}` : `${q} un., custo fixo dividido por ${who.length}`)
        : it.basis === 'pessoa' ? `${q} x ${who.length} pessoas` : it.basis === 'pessoa_noite' ? `${q} x ${nights} pessoas-noite` : `${q} x ${mult} pessoas-dia`,
    };
    if (status === 'ok') {
      const byNight = it.basis === 'pessoa_noite' || (it.basis === 'grupo' && it.split === 'noites' && nights > 0);
      const w = who.map((t) => (byNight ? t.nights : it.basis === 'pessoa_dia' ? (t.nights ? t.nights + 1 : e.days) : 1));
      if (w.some((x) => x > 0)) {
        const [a, b, c] = [tot.low, tot.likely, tot.high].map((x) => allocate(x, w));
        who.forEach((t, i) => { add(low, t.id, a[i]); add(mid, t.id, b[i]); add(high, t.id, c[i]); line.perTraveler[t.id] = b[i]; });
      } else { line.status = 'lacuna'; gaps.push(`${it.name}: faltam as noites de quem participa`); lines.push(line); continue; }
    }
    if (status === 'lacuna') gaps.push(it.likely === null ? `${it.name}: preço não informado` : `${it.name}: ninguém participa`);
    lines.push(line);
  }

  for (const car of e.cars) {
    const occ = T.filter((t) => t.car === car.id).map((t) => t.id);
    if (!occ.length) { warnings.push(`${car.name} está sem ocupantes e ficou fora da conta.`); continue; }
    if (occ.length > 5) warnings.push(`${car.name} tem ${occ.length} pessoas. Confira se cabem.`);
    if (car.tollOut === null || car.tollBack === null) gaps.push(`${car.name}: pedágio não informado`);
    const missing = [!car.distM && 'distância', !car.kmlMil && 'consumo', car.priceMil === null && 'preço do litro'].filter(Boolean);
    if (missing.length) gaps.push(`${car.name}: falta ${missing.join(', ')}`);
    const r = carCost({ distM: car.distM, includesReturn: car.includesReturn, hasReturn: true, kmlMil: car.kmlMil, priceMil: car.priceMil ?? 0,
      tollOut: car.tollOut ?? 0, tollBack: car.tollBack ?? 0, out: occ, back: occ });
    for (const id in r.shares) { add(low, id, r.shares[id]); add(mid, id, r.shares[id]); add(high, id, r.shares[id]); }
    const common = { kind: 'fixo' as const, origin: car.origin, source: car.source };
    lines.push({ id: car.id + ':c', name: `Combustível do ${car.name}`, category: 'combustivel', status: missing.length ? 'lacuna' : 'ok',
      low: r.fuel, likely: r.fuel, high: r.fuel, perTraveler: r.fuelShares, ...common,
      formula: `${r.totalKm.toLocaleString('pt-BR')} km no total, dividido por ${occ.length} ocupantes` });
    lines.push({ id: car.id + ':p', name: `Pedágios do ${car.name}`, category: 'pedagios', status: car.tollOut === null || car.tollBack === null ? 'lacuna' : 'ok',
      low: r.toll, likely: r.toll, high: r.toll, perTraveler: r.tollShares, ...common, formula: `Dividido por ${occ.length} ocupantes` });
  }
  if (e.cars.length) {
    const no = T.filter((t) => !t.car).length;
    if (no) warnings.push(`${no} ${no === 1 ? 'pessoa está' : 'pessoas estão'} sem carro. Defina o transporte.`);
  }

  const ok = lines.filter((l) => l.status === 'ok' || (l.status === 'lacuna' && l.likely > 0));
  const sum = (k: 'low' | 'likely' | 'high') => ok.reduce((a, l) => a + l[k], 0);
  const cat = new Map<string, number>();
  ok.forEach((l) => cat.set(l.category, (cat.get(l.category) ?? 0) + l.likely));
  return {
    lines: lines.filter((l) => l.status !== 'fora'), outside: lines.filter((l) => l.status === 'fora'),
    low: sum('low'), likely: sum('likely'), high: sum('high'), gaps, warnings,
    perTraveler: T.map((t) => ({ id: t.id, name: t.name, low: low.get(t.id) ?? 0, likely: mid.get(t.id) ?? 0, high: high.get(t.id) ?? 0 })),
    byCategory: [...cat].map(([category, likely]) => ({ category, likely })).sort((a, b) => b.likely - a.likely),
    fixed: ok.filter((l) => l.kind === 'fixo').reduce((a, l) => a + l.likely, 0),
    variable: ok.filter((l) => l.kind === 'variavel').reduce((a, l) => a + l.likely, 0),
  };
}

/** Muda o número de viajantes. Custos fixos continuam iguais; os variáveis acompanham. */
export function withTravelers(e: Estimate, n: number): Estimate {
  const T = e.travelers.slice(0, Math.max(1, n)).map((t) => ({ ...t }));
  const nights = e.travelers.length ? Math.max(...e.travelers.map((t) => t.nights)) : Math.max(0, e.days - 1);
  while (T.length < n) {
    const load = e.cars.map((c) => ({ id: c.id, n: T.filter((t) => t.car === c.id).length })).filter((c) => c.n < 5).sort((a, b) => a.n - b.n);
    let k = T.length + 1;
    while (T.some((t) => t.id === `v${k}`)) k++;
    T.push({ id: `v${k}`, name: `Viajante ${T.length + 1}`, nights, car: load[0]?.id ?? null });
  }
  const ids = new Set(T.map((t) => t.id));
  return { ...e, travelers: T, items: e.items.map((i) => (i.who === 'todos' ? i : { ...i, who: i.who.filter((x) => ids.has(x)) })) };
}
