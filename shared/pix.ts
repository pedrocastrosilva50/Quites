/**
 * Pix Copia e Cola estático, conforme o Manual de Padrões para Iniciação do Pix
 * (BCB, versão 2.11.0, seção 2.6) e o Manual do BR Code. Campo = ID(2) + tamanho(2) + valor.
 */
export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria';
export interface PixData { type: PixKeyType; key: string; name: string; city: string }

const f = (id: string, v: string) => id + String(v.length).padStart(2, '0') + v;
const ascii = (s: string, max: number) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .\-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

/** CRC16-CCITT: polinômio 0x1021, valor inicial 0xFFFF. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function mod11(vals: number[], weights: number[]) {
  const r = vals.reduce((a, v, i) => a + v * weights[i], 0) % 11;
  return r < 2 ? 0 : 11 - r;
}
export function validCPF(d: string) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const n = [...d].map(Number);
  return mod11(n.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]) === n[9] && mod11(n.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) === n[10];
}
/** Aceita o CNPJ numérico e o alfanumérico (letra vale código ASCII - 48). */
export function validCNPJ(d: string) {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(d) || /^(.)\1+$/.test(d)) return false;
  const n = [...d].map((c) => c.charCodeAt(0) - 48);
  const w = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return mod11(n.slice(0, 12), w.slice(1)) === n[12] && mod11(n.slice(0, 13), w) === n[13];
}

/** Devolve a chave no formato do DICT ou null se for inválida. */
export function normalizeKey(type: PixKeyType, raw: string): string | null {
  const s = raw.trim();
  switch (type) {
    case 'cpf': { const d = s.replace(/\D/g, ''); return validCPF(d) ? d : null; }
    case 'cnpj': { const d = s.toUpperCase().replace(/[^0-9A-Z]/g, ''); return validCNPJ(d) ? d : null; }
    case 'email': { const e = s.toLowerCase(); return e.length <= 77 && /^[a-z0-9.!#$&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e) ? e : null; }
    case 'telefone': {
      let d = s.replace(/\D/g, '');
      if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
      return /^[1-9]\d9\d{8}$/.test(d) ? '+55' + d : null;
    }
    case 'aleatoria': { const u = s.toLowerCase(); return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(u) ? u : null; }
    default: return null;
  }
}

export function pixPayload(p: { key: string; name: string; city: string; cents?: number; txid?: string }): string {
  const txid = p.txid ?? '***';
  if (txid !== '***' && !/^[A-Za-z0-9]{1,25}$/.test(txid)) throw new Error('txid inválido');
  if (!p.key || p.key.length > 77) throw new Error('chave inválida');
  if (p.cents !== undefined && (!Number.isSafeInteger(p.cents) || p.cents <= 0)) throw new Error('valor inválido');
  const name = ascii(p.name, 25), city = ascii(p.city, 15);
  if (!name || !city) throw new Error('nome e cidade são obrigatórios');
  const amount = p.cents === undefined ? '' : f('54', `${Math.floor(p.cents / 100)}.${String(p.cents % 100).padStart(2, '0')}`);
  const body = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', p.key)) + f('52', '0000') + f('53', '986') + amount
    + f('58', 'BR') + f('59', name) + f('60', city) + f('62', f('05', txid)) + '6304';
  return body + crc16(body);
}

/** Leitor do BR Code, usado nos testes e na conferência antes de pagar. */
export function parsePix(code: string) {
  const read = (s: string) => {
    const o: Record<string, string> = {};
    for (let i = 0; i + 4 <= s.length;) { const n = Number(s.slice(i + 2, i + 4)); o[s.slice(i, i + 2)] = s.slice(i + 4, i + 4 + n); i += 4 + n; }
    return o;
  };
  const r = read(code), acc = read(r['26'] ?? '');
  const [a, b] = (r['54'] ?? '').split('.');
  return { key: acc['01'], gui: acc['00'], cents: r['54'] ? Number(a) * 100 + Number(b) : null, name: r['59'], city: r['60'],
    txid: read(r['62'] ?? '')['05'], crcOk: crc16(code.slice(0, -4)) === code.slice(-4) };
}
/** Mostra a chave sem expor o documento inteiro. */
export const maskKey = (t: PixKeyType, k: string) =>
  t === 'cpf' ? `***.${k.slice(3, 6)}.${k.slice(6, 9)}-**` : t === 'telefone' ? `${k.slice(0, 5)} *****-${k.slice(-4)}` : k;
