import { describe, expect, it } from 'vitest';
import { allocate, centsToInput, parseBRL } from '../shared/money.ts';
import { computeSplit, unionIds } from '../shared/split.ts';
import { carCost, lodgingShares, nightsBetween } from '../shared/plan.ts';
import { calcEstimate, withTravelers, type Estimate } from '../shared/estimate.ts';
import { crc16, normalizeKey, parsePix, pixPayload, validCNPJ } from '../shared/pix.ts';
import { parseReceipt } from '../shared/receipt.ts';

const cents = (r: any) => r.shares.map((s: any) => s.cents), O = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

describe('dinheiro', () => {
  it('lê valores escritos à brasileira', () => {
    expect(['1.234,56', 'R$ 12', '0,5', '1234.5', '1.000', '12,345', 'abc', ''].map(parseBRL)).toEqual([123456, 1200, 50, 123450, 100000, null, null, null]);
    expect(centsToInput(123456)).toBe('1.234,56');
  });
  it('a soma das partes sempre fecha (5.000 sorteios)', () => {
    let x = 7; const rnd = (n: number) => (x = (x * 48271) % 2147483647) % n;
    for (let i = 0; i < 5000; i++) {
      const total = 1 + rnd(1_000_000_000), w = Array.from({ length: 1 + rnd(20) }, () => rnd(10000)); w[0]++;
      const p = allocate(total, w);
      expect(p.reduce((a, b) => a + b, 0)).toBe(total);
      expect(p.every((v) => v >= 0)).toBe(true);
      expect(allocate(total, w)).toEqual(p);
    }
  });
});

describe('T01 e T02: divisão', () => {
  it('T01: R$ 100 por três', () => {
    expect(cents(computeSplit(10000, { mode: 'igual', ids: ['c', 'a', 'b'] }, O))).toEqual([3334, 3333, 3333]);
    expect(computeSplit(10000, { mode: 'igual', ids: ['b', 'c', 'a'] }, O)).toEqual(computeSplit(10000, { mode: 'igual', ids: ['a', 'b', 'c'] }, O));
  });
  it('T02: porcentagens, com 110% rejeitado', () => {
    expect(cents(computeSplit(24000, { mode: 'porcentagem', bps: { a: 5000, b: 3000, c: 2000 } }, O))).toEqual([12000, 7200, 4800]);
    const r = computeSplit(24000, { mode: 'porcentagem', bps: { a: 5000, b: 3000, c: 3000 } }, O);
    expect(r).toMatchObject({ ok: false, error: 'As porcentagens somam 110%. Precisam somar 100%.' });
  });
  it('T02: valores personalizados', () => {
    expect(cents(computeSplit(10000, { mode: 'valores', values: { a: 7000, b: 3000 } }, O))).toEqual([7000, 3000]);
    expect(computeSplit(10000, { mode: 'valores', values: { a: 7000, b: 2999 } }, O)).toMatchObject({ ok: false, diff: 1 });
  });
  it('T02: item compartilhado por apenas duas pessoas', () => {
    const items = [{ name: 'Pizza', cents: 5001, ids: ['a', 'b'] }, { name: 'Suco', cents: 999, ids: ['c'] }];
    expect(cents(computeSplit(6000, { mode: 'consumo', items }, O))).toEqual([2501, 2500, 999]);
    expect(computeSplit(6600, { mode: 'consumo', items }, O).ok).toBe(false);
    const taxa = computeSplit(6600, { mode: 'consumo', items, proporcional: true }, O);
    expect(cents(taxa).reduce((a: number, b: number) => a + b)).toBe(6600);
  });
  it('quem está em dois subgrupos entra uma vez só', () => {
    expect(cents(computeSplit(9000, { mode: 'igual', ids: unionIds(['a', 'b'], ['b', 'c']) }, O))).toEqual([3000, 3000, 3000]);
    expect(cents(computeSplit(9000, { mode: 'igual', ids: ['a', 'b', 'b', 'c'] }, O))).toEqual([3000, 3000, 3000]);
  });
  it('recusa gente de fora, negativos e frações de centavo', () => {
    expect(computeSplit(100, { mode: 'igual', ids: ['x'] }, O).ok).toBe(false);
    expect(computeSplit(100, { mode: 'valores', values: { a: 150, b: -50 } }, O).ok).toBe(false);
    expect(computeSplit(100.5, { mode: 'igual', ids: ['a'] }, O).ok).toBe(false);
    expect(computeSplit(0, { mode: 'igual', ids: ['a'] }, O).ok).toBe(false);
  });
});

describe('T05: carro', () => {
  const base = { distM: 400_000, includesReturn: true, hasReturn: true, kmlMil: 10_000, priceMil: 6000, tollOut: 3000, tollBack: 3000, out: ['a', 'b', 'c', 'd'], back: ['a', 'b', 'c', 'd'] };
  it('400 km, 10 km/l, R$ 6, R$ 60 de pedágio, 4 pessoas', () => {
    const r = carCost(base);
    expect(r).toMatchObject({ fuel: 24000, toll: 6000, total: 30000, totalKm: 400 });
    expect(r.shares).toEqual({ a: 7500, b: 7500, c: 7500, d: 7500 });
  });
  it('só dobra a distância quando ela não inclui a volta', () => expect(carCost({ ...base, distM: 200_000, includesReturn: false }).total).toBe(30000));
  it('trecho sem ocupantes é sinalizado, nunca some da conta', () => { expect(carCost({ ...base, back: [] }).uncovered).toBe(15000); expect(carCost(base).uncovered).toBe(0); });
  it('ocupantes diferentes na volta', () => {
    const r = carCost({ ...base, back: ['a', 'b'] });
    expect(r.shares).toEqual({ a: 3750 + 7500, b: 3750 + 7500, c: 3750, d: 3750 });
    expect(Object.values(r.shares).reduce((x, y) => x + y)).toBe(r.total);
  });
});

describe('T06: hospedagem', () => {
  it('R$ 1.200 com 3, 2 e 1 noite', () => {
    const r = lodgingShares(120000, [{ id: 'a', nights: 3 }, { id: 'b', nights: 2 }, { id: 'c', nights: 1 }]);
    expect(r.personNights).toBe(6); expect(r.shares.map((s) => s.cents)).toEqual([60000, 40000, 20000]);
    expect(cents(computeSplit(120000, { mode: 'noites', nights: { a: 3, b: 2, c: 1 } }, O))).toEqual([60000, 40000, 20000]);
  });
  it('a data de saída não conta', () => { expect(nightsBetween('2027-12-10', '2027-12-14')).toBe(4); expect(nightsBetween('2027-12-10', '2027-12-10')).toBe(0); });
  it('R$ 180 para três pessoas de um grupo de oito', () => expect(computeSplit(18000, { mode: 'igual', ids: ['b', 'e', 'h'] }, O)).toEqual({ ok: true, shares: [{ userId: 'b', cents: 6000 }, { userId: 'e', cents: 6000 }, { userId: 'h', cents: 6000 }] }));
});

describe('T10: simulação', () => {
  const e: Estimate = { title: 'Angra', days: 5, premises: [], travelers: O.map((id, i) => ({ id, name: id, nights: 4, car: i < 4 ? 'c1' : 'c2' })),
    cars: [1, 2].map((k) => ({ id: 'c' + k, name: 'Carro ' + k, distM: 800_000, includesReturn: true, kmlMil: 10_000, priceMil: 6000, tollOut: 2000, tollBack: 2000, origin: 'hipotese' as const })),
    items: [
      { id: 'casa', name: 'Casa', category: 'hospedagem', basis: 'grupo', qty: 1, low: null, likely: 320000, high: null, who: 'todos', split: 'noites', origin: 'informado' },
      { id: 'churras', name: 'Churrasco', category: 'mercado', basis: 'pessoa', qty: 1, low: 6000, likely: 8000, high: 11000, who: 'todos', origin: 'hipotese' },
      { id: 'lancha', name: 'Lancha', category: 'passeios', basis: 'grupo', qty: 1, low: 150000, likely: 200000, high: 300000, who: 'todos', origin: 'pesquisado', off: true },
      { id: 'comb', name: 'Combustível da lancha', category: 'passeios', basis: 'grupo', qty: 1, low: null, likely: 30000, high: null, who: 'todos', origin: 'hipotese', includedIn: 'churras' },
      { id: 'taxa', name: 'Taxa de limpeza', category: 'hospedagem', basis: 'grupo', qty: 1, low: null, likely: null, high: null, who: 'todos', origin: 'hipotese' }] };
  const r = calcEstimate(e);
  it('casa de R$ 3.200 custa R$ 400 por pessoa', () => expect(Object.values(r.lines.find((l) => l.id === 'casa')!.perTraveler)).toEqual(Array(8).fill(40000)));
  it('categoria desativada, item incluído e lacuna ficam fora do total', () => {
    expect(r.outside.map((l) => l.id)).toEqual(['lancha']); expect(r.gaps).toEqual(['Taxa de limpeza: preço não informado']);
    expect(r.likely).toBe(320000 + 64000 + 2 * (48000 + 4000));
    expect(r.perTraveler.reduce((a, t) => a + t.likely, 0)).toBe(r.likely);
    expect(r.low).toBeLessThan(r.likely); expect(r.high).toBeGreaterThan(r.likely);
  });
  it('mudar o número de pessoas mantém o fixo e altera o variável', () => {
    const x = calcEstimate(withTravelers(e, 10));
    expect(x.fixed).toBe(r.fixed); expect(x.variable).toBe(r.variable / 8 * 10);
    expect(x.lines.find((l) => l.id === 'casa')!.perTraveler.a).toBe(32000);
    expect(x.lines.find((l) => l.id === 'churras')!.perTraveler.a).toBe(8000);
  });
});

describe('T11: Pix (manual do Banco Central, 2.11.0)', () => {
  it('reproduz o exemplo oficial da seção 2.6.3, com CRC 1D3D', () => {
    expect(pixPayload({ key: '123e4567-e12b-12d1-a456-426655440000', name: 'Fulano de Tal', city: 'BRASILIA' }))
      .toBe('00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D');
    expect(crc16('123456789')).toBe('29B1'); // vetor clássico do CRC-16/CCITT-FALSE
  });
  it('leva valor, destinatário e identificador', () => {
    const p = parsePix(pixPayload({ key: 'fulano@exemplo.com.br', name: 'José Conceição da Silva Sauro', city: 'São João do Meriti', cents: 10005, txid: 'QT123' }));
    expect(p).toMatchObject({ key: 'fulano@exemplo.com.br', cents: 10005, txid: 'QT123', crcOk: true, city: 'Sao Joao do Mer' });
    expect(p.name.length).toBeLessThanOrEqual(25);
  });
  it('confere as chaves', () => {
    expect(normalizeKey('cpf', '529.982.247-25')).toBe('52998224725'); expect(normalizeKey('cpf', '529.982.247-26')).toBeNull();
    expect(normalizeKey('telefone', '(11) 98765-4321')).toBe('+5511987654321'); expect(normalizeKey('telefone', '1234')).toBeNull();
    expect(validCNPJ('11222333000181')).toBe(true); expect(validCNPJ('12ABC34501DE35')).toBe(true); expect(validCNPJ('12ABC34501DE36')).toBe(false);
  });
});

describe('T09: leitura da nota', () => {
  it('escolhe o total final quando há subtotal e desconto', () => {
    expect(parseReceipt('SUPERMERCADO EXEMPLO\nARROZ 5KG 25,90\nSUBTOTAL R$ 112,40\nDESCONTO 12,40\nTOTAL A PAGAR R$ 100,00\nDINHEIRO 120,00\nTROCO 20,00')).toMatchObject({ total: 10000, confidence: 'alta', category: 'mercado' });
  });
  it('sinaliza dúvida quando a conta não fecha', () => {
    expect(parseReceipt('SUBTOTAL 112,40\nDESCONTO 10,00\nTOTAL 100,00').confidence).toBe('duvida');
    expect(parseReceipt('TOTAL 100,00\nVALOR A PAGAR 90,00').confidence).toBe('duvida');
    expect(parseReceipt('SUBTOTAL 112,40').confidence).toBe('duvida');
    expect(parseReceipt('TOTAL 100,00', 40).confidence).toBe('duvida');
  });
  it('não inventa valor em imagem ilegível', () => expect(parseReceipt('~~ ;; l1| ..\n#$ x')).toMatchObject({ total: null, confidence: 'falhou' }));
  it('ignora tributos e quantidade de itens', () => expect(parseReceipt('QTD TOTAL DE ITENS 003\nVALOR TOTAL R$ 1.234,56\nTRIBUTOS TOTAIS INCIDENTES 210,10')).toMatchObject({ total: 123456, confidence: 'alta' }));
});
