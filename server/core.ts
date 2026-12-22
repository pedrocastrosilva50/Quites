import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { DB, Q, Row } from './db.ts';

export class ApiError extends Error {
  status: number; code: string; extra: Row;
  constructor(status: number, code: string, message: string, extra: Row = {}) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
export const bad = (msg: string, extra?: Row) => new ApiError(422, 'invalido', msg, extra);
export const forbidden = (msg = 'Você não tem permissão para fazer isso.') => new ApiError(403, 'sem_permissao', msg);
export const notFound = (msg = 'Não encontrado.') => new ApiError(404, 'nao_encontrado', msg);
export const conflict = (code: string, msg: string, extra?: Row) => new ApiError(409, code, msg, extra);

export const uid = () => randomUUID();
export const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex');
export const J = (v: unknown) => JSON.stringify(v ?? null);

export interface Ctx { db: DB; secret: string; now: () => Date; pushQueue: PushJob[]; sendPush?: (j: PushJob) => Promise<void> }
export interface PushJob { userId: string; title: string; body: string; link: string; tag: string }

export function makeCrypto(secret: string) {
  const key = createHash('sha256').update('enc:' + secret).digest();
  return {
    mac: (kind: string, v: string) => createHmac('sha256', secret).update(kind + ':' + v).digest('hex'),
    enc(v: string) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
      const d = Buffer.concat([c.update(v, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
    },
    dec(v: string) {
      const b = Buffer.from(v, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

// Sem letras e números que se confundem (0/O, 1/I/L). 20 símbolos = ~99 bits: não dá para adivinhar.
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const newCode = () => Array.from({ length: 5 }, () => Array.from({ length: 4 }, () => ALPHA[randomInt(ALPHA.length)]).join('')).join('-');
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '');
export const newToken = () => randomBytes(24).toString('base64url');

/** Conta tentativas no banco, então o limite vale mesmo se o servidor reiniciar. */
export async function limit(db: Q, key: string, max: number, seconds: number, msg = 'Muitas tentativas. Espere um pouco e tente de novo.') {
  const [r] = await db.q(
    `INSERT INTO rate_limits(key,count,resets_at) VALUES ($1,1,now()+make_interval(secs=>$2))
     ON CONFLICT (key) DO UPDATE SET count = CASE WHEN rate_limits.resets_at < now() THEN 1 ELSE rate_limits.count+1 END,
       resets_at = CASE WHEN rate_limits.resets_at < now() THEN now()+make_interval(secs=>$2) ELSE rate_limits.resets_at END
     RETURNING count, resets_at`, [key, seconds]);
  if (r.count > max) {
    const wait = Math.max(1, Math.ceil((new Date(r.resets_at).getTime() - Date.now()) / 1000));
    throw new ApiError(429, 'limite', msg, { retryAfter: wait });
  }
}

export const str = (v: unknown, name: string, max: number, min = 1) => {
  if (typeof v !== 'string') throw bad(`Preencha ${name}.`);
  const s = v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length < min) throw bad(`Preencha ${name}.`);
  if (s.length > max) throw bad(`O texto de ${name} passou de ${max} caracteres.`);
  return s;
};
export const int = (v: unknown, name: string, min: number, max: number) => {
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) throw bad(`Valor inválido em ${name}.`);
  return v as number;
};

export async function audit(t: Q, group: string, actor: string, action: string, entity: string, id: string, before: unknown, after: unknown) {
  await t.q('INSERT INTO audit(group_id,actor,action,entity,entity_id,before,after) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)',
    [group, actor, action, entity, id, J(before), J(after)]);
}

export interface Note { type: string; title: string; body: string; link: string; dedupe: string; pair?: string }
export async function notify(t: Q, queue: PushJob[], users: string[], group: string | null, n: Note) {
  for (const u of new Set(users)) {
    const r = await t.q(`INSERT INTO notifications(user_id,group_id,type,title,body,link,dedupe,pair) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (user_id,dedupe) DO NOTHING RETURNING id`, [u, group, n.type, n.title, n.body, n.link, n.dedupe, n.pair ?? null]);
    if (r.length) queue.push({ userId: u, title: n.title, body: n.body, link: n.link, tag: n.dedupe });
  }
}
export const pairKey = (g: string, a: string, b: string) => `${g}:${[a, b].sort().join(':')}`;
