import { allocate, divRound } from './money.ts';

export interface CarInput {
  /** distância em metros, preço em milésimos de real por litro, consumo em milésimos de km/l */
  distM: number; includesReturn: boolean; hasReturn: boolean;
  kmlMil: number; priceMil: number; tollOut: number; tollBack: number;
  out: string[]; back: string[]; // ocupantes na ida e na volta
}
export interface CarResult {
  totalKm: number; liters: number; fuel: number; toll: number; total: number;
  shares: Record<string, number>; fuelShares: Record<string, number>; tollShares: Record<string, number>;
  sameOccupants: boolean; uncovered: number; // custo de um trecho sem ninguém: nunca pode sumir calado
}

/** Combustível = distância total / consumo * preço. A volta nunca é contada duas vezes. */
export function carCost(c: CarInput): CarResult {
  const legs = c.hasReturn ? 2 : 1;
  const totalM = c.hasReturn && !c.includesReturn ? c.distM * 2 : c.distM;
  const fuel = c.kmlMil > 0 && c.priceMil > 0
    ? Number(divRound(BigInt(totalM) * BigInt(c.priceMil), BigInt(c.kmlMil) * 10n)) : 0;
  const tollBack = c.hasReturn ? c.tollBack : 0;
  const back = c.hasReturn ? c.back : [];
  const key = (l: string[]) => [...l].sort().join();
  const same = !c.hasReturn || key(c.out) === key(back);
  const split = (outC: number, backC: number) => {
    const res: Record<string, number> = {};
    const add = (ids: string[], cents: number) => {
      if (!ids.length || !cents) return;
      allocate(cents, ids.map(() => 1)).forEach((v, i) => { res[ids[i]] = (res[ids[i]] ?? 0) + v; });
    };
    if (same) add(c.out, outC + backC); else { add(c.out, outC); add(back, backC); }
    return res;
  };
  const [fOut, fBack = 0] = allocate(fuel, legs === 2 ? [1, 1] : [1]);
  const fuelShares = split(fOut, fBack);
  const tollShares = split(c.tollOut, tollBack);
  const shares: Record<string, number> = {};
  for (const m of [fuelShares, tollShares]) for (const k in m) shares[k] = (shares[k] ?? 0) + m[k];
  return {
    totalKm: totalM / 1000, liters: c.kmlMil > 0 ? totalM / c.kmlMil : 0,
    fuel, toll: c.tollOut + tollBack, total: fuel + c.tollOut + tollBack,
    shares, fuelShares, tollShares, sameOccupants: same,
    uncovered: fuel + c.tollOut + tollBack - Object.values(shares).reduce((a, b) => a + b, 0),
  };
}

/** Noites entre duas datas ISO. A data de saída não conta como nova diária. */
export function nightsBetween(checkin: string, checkout: string): number {
  const d = (Date.parse(checkout + 'T00:00:00Z') - Date.parse(checkin + 'T00:00:00Z')) / 86400000;
  return Number.isFinite(d) && d > 0 ? Math.round(d) : 0;
}

/** Hospedagem de preço fechado: total / pessoas-noite * noites de cada um. */
export function lodgingShares(total: number, stays: { id: string; nights: number }[]) {
  const personNights = stays.reduce((a, s) => a + s.nights, 0);
  const cents = personNights ? allocate(total, stays.map((s) => s.nights)) : stays.map(() => 0);
  return { personNights, shares: stays.map((s, i) => ({ ...s, cents: cents[i] })) };
}
