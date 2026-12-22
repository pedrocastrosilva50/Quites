import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { brl, MAX_CENTS } from '../shared/money.ts';
import { computeSplit, type SplitInput } from '../shared/split.ts';
import { carCost } from '../shared/plan.ts';
import { calcEstimate } from '../shared/estimate.ts';
import { CATEGORIES, FEATURES, GROUP_TYPES } from '../shared/catalog.ts';
import { daysApart, isDate, isoToday, br } from '../shared/dates.ts';
import { maskKey, normalizeKey, pixPayload, type PixKeyType } from '../shared/pix.ts';
import type { DB, Q, Row } from './db.ts';
import { ApiError, audit, bad, cleanCode, conflict, forbidden, int, J, limit, makeCrypto, newCode, newToken, notFound, notify, pairKey, sha, str, uid, type PushJob } from './core.ts';
import { answerProposal, createPayment, expenseObligations, openItems, pairState, postExpense, propose, resolvePayment } from './ledger.ts';
import { cleanEstimate, redact, runAssistant, type AssistantConfig } from './assistant.ts';
import { buildReport } from './report.ts';
import { TRASH_DAYS } from './erase.ts';

export interface AppOptions {
  db: DB; secret: string; https?: boolean; proxyHops?: number; assistant?: AssistantConfig;
  push?: { publicKey: string; send: (sub: Row, payload: string) => Promise<'ok' | 'gone' | 'erro'> };
}
type Env = { Variables: { user: Row; sid: string; lim: string | null } };
type C = Context<Env>;
type Mut = { t: Q; g: Row; m: Row; me: string; name: string; push: PushJob[]; admin: boolean };
const DAY = 86400;
const PUSH_HOSTS = /(^|\.)(googleapis\.com|mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

function sniff(b: Uint8Array): string | null {
  const h = Buffer.from(b.subarray(0, 12));
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return 'image/jpeg';
  if (h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (h.toString('latin1', 0, 4) === 'RIFF' && h.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (h.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}
const same = (a: string, b: string) => {
  const w = (s: string) => new Set(s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 2));
  const x = w(a), y = w(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  return [...x].filter((v) => y.has(v)).length / Math.min(x.size, y.size) >= 0.5;
};

export function createApp(o: AppOptions) {
  const { db } = o;
  const cr = makeCrypto(o.secret);
  const COOKIE = 'quites_sessao';
  const app = new Hono<Env>();
  const api = new Hono<Env>();

  async function flush(jobs: PushJob[]) {
    if (!o.push || !jobs.length) return;
    for (const j of jobs) {
      const subs = await db.q('SELECT * FROM push_subs WHERE user_id=$1', [j.userId]);
      for (const s of subs) {
        const r = await o.push.send(s, JSON.stringify(j)).catch(() => 'erro' as const);
        if (r === 'gone') await db.q('DELETE FROM push_subs WHERE endpoint=$1', [s.endpoint]);
      }
    }
  }
  const ip = (c: C) => {
    if (o.proxyHops) { const f = (c.req.header('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean); const v = f[Math.max(0, f.length - o.proxyHops)]; if (v) return v; }
    return (c.env as any)?.incoming?.socket?.remoteAddress ?? 'local';
  };
  async function body(c: C): Promise<Row> {
    const b = await c.req.json().catch(() => null);
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('Pedido inválido.');
    return b;
  }
  async function startSession(c: C, t: Q, userId: string, link?: { id: string; group: string }) {
    const token = newToken();
    await t.q(`INSERT INTO sessions(id,user_id,token_hash,device,expires_at,reconnect_id,scope_group,limited_until) VALUES ($1,$2,$3,$4,now()+interval '180 days',$5,$6,CASE WHEN $5::text IS NULL THEN NULL ELSE now()+interval '24 hours' END)`,
      [uid(), userId, sha(token), (c.req.header('user-agent') ?? '').slice(0, 160), link?.id ?? null, link?.group ?? null]);
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', secure: !!o.https, path: '/', maxAge: 180 * DAY });
  }

  app.onError((e, c) => {
    if (e instanceof ApiError) {
      if (e.extra.retryAfter) c.header('Retry-After', String(e.extra.retryAfter));
      return c.json({ error: e.code, message: e.message, ...e.extra }, e.status as any);
    }
    console.error('[erro]', c.req.method, new URL(c.req.url).pathname, (e as Error).name, (e as any).code ?? '', process.env.QUITES_DEBUG ? e : '');
    return c.json({ error: 'interno', message: 'Algo falhou no servidor. Tente de novo.' }, 500);
  });
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    c.header('Permissions-Policy', 'geolocation=(), microphone=(), payment=()');
    if (o.https) c.header('Strict-Transport-Security', 'max-age=31536000');
    if (!c.res.headers.get('Content-Security-Policy')) c.header('Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  });

  api.get('/health', async (c) => { await db.q('SELECT 1'); return c.json({ ok: true }); });
  api.use('*', bodyLimit({ maxSize: 9 * 1024 * 1024, onError: () => { throw new ApiError(413, 'grande', 'O arquivo passa do limite de 8 MB.'); } }));
  // CSRF: outro site não consegue mandar este cabeçalho sem passar pelo CORS, que não é liberado.
  api.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'GET' && c.req.header('x-quites') !== '1') throw new ApiError(403, 'origem', 'Pedido recusado.');
    await next();
  });

  // ---------- entrada ----------
  api.post('/session', async (c) => {
    await limit(db, `novo:${ip(c)}`, 30, 3600);
    const b = await body(c), name = str(b.name, 'seu nome', 40), code = newCode(), id = uid();
    await db.tx(async (t) => {
      await t.q('INSERT INTO users(id,name,code_hash,code_at) VALUES ($1,$2,$3,now())', [id, name, cr.mac('codigo', cleanCode(code))]);
      await startSession(c, t, id);
    });
    return c.json({ user: { id, name }, code }, 201);
  });
  api.post('/recover', async (c) => {
    const b = await body(c), k = `rec:${ip(c)}`;
    await limit(db, k, 8, 900, 'Muitas tentativas com código errado. Espere 15 minutos.');
    const code = cleanCode(String(b.code ?? ''));
    const [u] = code.length === 20 ? await db.q('SELECT id,name FROM users WHERE code_hash=$1', [cr.mac('codigo', code)]) : [];
    if (!u) throw new ApiError(401, 'codigo', 'Código não reconhecido. Confira as letras e os números.');
    await db.q('DELETE FROM rate_limits WHERE key=$1', [k]);
    await startSession(c, db, u.id);
    return c.json({ user: u });
  });
  api.get('/invites/:token', async (c) => {
    await limit(db, `conv:${ip(c)}`, 60, 600);
    const [i] = await db.q(`SELECT g.id, g.name, g.type, u.name AS by, (i.revoked_at IS NULL AND i.expires_at>now() AND g.status='ativo' AND g.deleted_at IS NULL) AS ok,
      (SELECT count(*) FROM members m WHERE m.group_id=g.id AND m.active)::int AS people FROM invites i JOIN groups g ON g.id=i.group_id JOIN users u ON u.id=i.created_by WHERE i.token=$1`, [c.req.param('token')]);
    if (!i || !i.ok) throw new ApiError(410, 'convite', 'Este convite não vale mais. Peça um link novo a quem administra o grupo.');
    return c.json({ group: { name: i.name, type: i.type, people: i.people }, by: i.by });
  });

  // ---------- link de reconexão ----------
  const LINK = `SELECT r.*, g.name AS group_name, u.name AS who, a.name AS by_name FROM reconnects r JOIN groups g ON g.id=r.group_id AND g.deleted_at IS NULL JOIN users u ON u.id=r.user_id JOIN users a ON a.id=r.created_by
    WHERE r.token_hash=$1 AND r.used_at IS NULL AND r.revoked_at IS NULL AND r.expires_at>now() AND (u.reconnect_blocked_until IS NULL OR u.reconnect_blocked_until<now())`;
  const deadLink = () => new ApiError(410, 'link', 'Este link já foi usado ou venceu. Peça outro a quem administra o grupo.');
  api.get('/reconnect/:token', async (c) => {
    await limit(db, `volta:${ip(c)}`, 30, 600);
    const [r] = await db.q(LINK, [sha(c.req.param('token'))]);
    if (!r) throw deadLink();
    return c.json({ name: r.who, group: r.group_name, by: r.by_name });
  });
  api.post('/reconnect/:token', async (c) => {
    await limit(db, `volta:${ip(c)}`, 30, 600);
    const push: PushJob[] = [];
    const out = await db.tx(async (t) => {
      const [r] = await t.q(LINK + ' FOR UPDATE OF r', [sha(c.req.param('token'))]);
      if (!r) throw deadLink();
      await t.q('UPDATE reconnects SET used_at=now() WHERE id=$1', [r.id]);
      await startSession(c, t, r.user_id, { id: r.id, group: r.group_id });
      await audit(t, r.group_id, r.user_id, 'conta_reconectada', 'membro', r.user_id, null, { link_de: r.created_by });
      // Todos os grupos da pessoa ficam sabendo: ninguém troca de aparelho às escondidas.
      const mates = await t.q(`SELECT m.group_id, m.user_id FROM members m JOIN members x ON x.group_id=m.group_id AND x.user_id=$1 AND x.active JOIN groups g ON g.id=m.group_id AND g.deleted_at IS NULL WHERE m.active AND m.user_id<>$1`, [r.user_id]);
      for (const m of mates) await notify(t, push, [m.user_id], m.group_id, { type: 'grupo', title: `${r.who} entrou em um aparelho novo`, body: `Com um link criado por ${r.by_name}. Se parecer estranho, fale com ${r.who}.`, link: `/g/${m.group_id}`, dedupe: `reco:${r.id}` });
      await notify(t, push, [r.user_id], r.group_id, { type: 'grupo', title: 'Sua conta entrou em um aparelho novo', body: `Pelo link que ${r.by_name} criou. Se não foi você, bloqueie na tela inicial.`, link: '/', dedupe: `reco:${r.id}` });
      return { group: r.group_id, name: r.who };
    });
    flush(push).catch(() => {});
    return c.json(out);
  });

  // ---------- sessão obrigatória daqui em diante ----------
  api.use('*', async (c, next) => {
    const tok = getCookie(c, COOKIE);
    const [s] = tok ? await db.q(`SELECT s.id AS sid, s.seen_at, s.limited_until, CASE WHEN s.limited_until>now() THEN s.scope_group END AS lim, u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()`, [sha(tok)]) : [];
    if (!s) throw new ApiError(401, 'sem_sessao', 'Entre com seu nome ou com seu código.');
    if (Date.now() - new Date(s.seen_at).getTime() > 3600_000) {
      await db.q(`UPDATE sessions SET seen_at=now(), expires_at=now()+interval '180 days' WHERE id=$1`, [s.sid]);
      setCookie(c, COOKIE, tok!, { httpOnly: true, sameSite: 'Lax', secure: !!o.https, path: '/', maxAge: 180 * DAY });
    }
    c.set('user', s); c.set('sid', s.sid); c.set('lim', s.lim ?? null);
    if (s.lim && !allowedWhileLimited(c.req.method, new URL(c.req.url).pathname.slice(4), s.lim)) throw new ApiError(403, 'conta_em_espera', 'Sua conta voltou por um link há pouco. Por segurança, isto libera 24 horas depois da entrada.', { until: s.limited_until });
    if (c.req.method !== 'GET') await limit(db, `mut:${s.id}`, 240, 60);
    await next();
  });

  /** Lista do que PODE nas primeiras 24 horas. O que não está aqui fica bloqueado, inclusive rotas futuras. */
  function allowedWhileLimited(method: string, path: string, gid: string) {
    if (method === 'GET' && /^\/(me|home|pulse|notifications|attachments\/[^/]+)$/.test(path)) return true;
    if (method === 'POST' && /^\/(logout|notifications\/read)$/.test(path)) return true;
    if (!path.startsWith(`/groups/${gid}`)) return false;
    const p = path.slice(8 + gid.length);
    if (method === 'GET') return /^(\/(history|assistant|pix\/[^/]+))?$/.test(p);
    if (method === 'POST') return /^\/(attachments|expenses|payments|shopping|checklist|plans|charge|assistant)$|^\/payments\/[^/]+\/cancelar$|^\/proposals\/[^/]+\/(recusar|cancelar)$/.test(p);
    return false;
  }
  const pixOf = (u: Row) => (u.pix_enc ? JSON.parse(cr.dec(u.pix_enc)) : null);
  api.get('/me', async (c) => {
    const u = c.get('user'), p = c.get('lim') ? null : pixOf(u);
    const [rc] = c.get('lim') ? [] : await db.q(`SELECT r.id, r.used_at AS "usedAt", r.created_at AS "createdAt", a.name AS by, g.name AS "group" FROM reconnects r JOIN users a ON a.id=r.created_by JOIN groups g ON g.id=r.group_id
      WHERE r.user_id=$1 AND r.acked_at IS NULL AND r.revoked_at IS NULL AND r.created_at>now()-interval '7 days' AND (r.used_at IS NOT NULL OR r.expires_at>now()) AND r.id IS DISTINCT FROM (SELECT reconnect_id FROM sessions WHERE id=$2) ORDER BY r.created_at DESC LIMIT 1`, [u.id, c.get('sid')]);
    const [own] = await db.q('SELECT reconnect_id IS NOT NULL AND created_at > $2::timestamptz AS x FROM sessions WHERE id=$1', [c.get('sid'), u.code_at]);
    const [n] = await db.q('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [u.id]);
    return c.json({ id: u.id, name: u.name, codeAt: u.code_at, reminders: u.reminders, unread: n.n, demo: u.is_demo, limitedUntil: c.get('lim') ? u.limited_until : null, needsCode: !c.get('lim') && !!own?.x, reconnect: rc ?? null,
      pix: p && { ...p, masked: maskKey(p.type, p.key) }, push: o.push?.publicKey ?? null });
  });
  api.patch('/me', async (c) => {
    const b = await body(c), u = c.get('user');
    if (b.name !== undefined) await db.q('UPDATE users SET name=$2 WHERE id=$1', [u.id, str(b.name, 'seu nome', 40)]);
    if (typeof b.reminders === 'boolean') await db.q('UPDATE users SET reminders=$2 WHERE id=$1', [u.id, b.reminders]);
    return c.json({ ok: true });
  });
  api.post('/me/code', async (c) => {
    const u = c.get('user'), b = await body(c);
    await limit(db, `cod:${u.id}`, 5, 3600);
    const code = newCode();
    await db.tx(async (t) => {
      await t.q('UPDATE users SET code_hash=$2, code_at=now() WHERE id=$1', [u.id, cr.mac('codigo', cleanCode(code))]);
      if (b.endOthers) await t.q('DELETE FROM sessions WHERE user_id=$1 AND id<>$2', [u.id, c.get('sid')]);
    });
    return c.json({ code });
  });
  /** "Não fui eu": derruba quem entrou pelo link e impede novos links por 30 dias. */
  api.post('/me/reconnect/:action', async (c) => {
    const u = c.get('user'), push: PushJob[] = [];
    if (c.req.param('action') === 'ok') { await db.q('UPDATE reconnects SET acked_at=now() WHERE user_id=$1 AND acked_at IS NULL', [u.id]); return c.json({ ok: true }); }
    if (c.req.param('action') !== 'bloquear') throw notFound();
    await db.tx(async (t) => {
      const rs = await t.q('UPDATE reconnects SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND acked_at IS NULL RETURNING id, group_id', [u.id]);
      await t.q('DELETE FROM sessions WHERE user_id=$1 AND reconnect_id = ANY($2::text[]) AND id<>$3', [u.id, rs.map((r) => r.id), c.get('sid')]);
      await t.q(`UPDATE users SET reconnect_blocked_until=now()+interval '30 days' WHERE id=$1`, [u.id]);
      for (const g of new Set(rs.map((r) => r.group_id as string))) {
        await audit(t, g, u.id, 'reconexao_bloqueada', 'membro', u.id, null, null);
        await notify(t, push, (await activeIds(t, g)).filter((x) => x !== u.id), g, { type: 'grupo', title: `${u.name} bloqueou um link de reconexão`, body: 'O pedido não partiu dessa pessoa. O acesso pelo link foi encerrado.', link: `/g/${g}`, dedupe: `reco-bloq:${rs[0].id}` });
      }
    });
    flush(push).catch(() => {});
    return c.json({ ok: true });
  });
  api.get('/me/sessions', async (c) => c.json(await db.q('SELECT id, device, created_at, seen_at, id=$2 AS current FROM sessions WHERE user_id=$1 AND expires_at>now() ORDER BY seen_at DESC LIMIT 30', [c.get('user').id, c.get('sid')])));
  api.delete('/me/sessions/:id', async (c) => { await db.q('DELETE FROM sessions WHERE id=$1 AND user_id=$2', [c.req.param('id'), c.get('user').id]); return c.json({ ok: true }); });
  api.post('/logout', async (c) => { await db.q('DELETE FROM sessions WHERE id=$1', [c.get('sid')]); deleteCookie(c, COOKIE, { path: '/' }); return c.json({ ok: true }); });
  api.put('/me/pix', async (c) => {
    const b = await body(c), key = normalizeKey(b.type as PixKeyType, String(b.key ?? ''));
    if (!key) throw bad('Esta chave Pix não parece válida para o tipo escolhido.');
    const p = { type: b.type, key, name: str(b.name, 'o nome do titular', 60), city: str(b.city, 'a cidade', 40) };
    try { pixPayload(p); } catch { throw bad('Confira o nome e a cidade do titular.'); }
    await db.q('UPDATE users SET pix_enc=$2 WHERE id=$1', [c.get('user').id, cr.enc(JSON.stringify(p))]);
    return c.json({ ok: true });
  });
  api.delete('/me/pix', async (c) => { await db.q('UPDATE users SET pix_enc=NULL WHERE id=$1', [c.get('user').id]); return c.json({ ok: true }); });

  /** Quem pode trazer de volta: administradores e qualquer pessoa com valor em aberto no grupo. */
  const CAN_RESTORE = `((m.role='admin' AND m.active) OR EXISTS (SELECT 1 FROM ledger l WHERE l.group_id=m.group_id AND (l.debtor=m.user_id OR l.creditor=m.user_id) GROUP BY l.debtor,l.creditor HAVING sum(l.cents)<>0))`;
  api.get('/home', async (c) => {
    const me = c.get('user').id, lim = c.get('lim');
    const groups = await db.q(`SELECT g.id,g.name,g.type,g.status,g.rev,g.start_date,g.end_date,g.is_demo,m.role,m.active,m.archived,
      (SELECT count(*) FROM members x WHERE x.group_id=g.id AND x.active)::int AS people,
      (SELECT coalesce(sum(CASE WHEN kind='despesa' THEN cents ELSE -cents END),0) FROM expenses e WHERE e.group_id=g.id AND status='ativa')::int AS spent
      FROM members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=$1 AND g.deleted_at IS NULL AND ($2::text IS NULL OR g.id=$2) ORDER BY (g.status='quitado'), g.created_at DESC`, [me, lim]);
    const debts = await db.q(`SELECT l.group_id AS "groupId", l.debtor, l.creditor, sum(l.cents)::int AS cents, ud.name AS "debtorName", uc.name AS "creditorName",
      (SELECT coalesce(sum(p.cents),0) FROM payments p WHERE p.group_id=l.group_id AND p.debtor=l.debtor AND p.creditor=l.creditor AND p.status='aguardando')::int AS pending
      FROM ledger l JOIN groups g ON g.id=l.group_id AND g.deleted_at IS NULL JOIN users ud ON ud.id=l.debtor JOIN users uc ON uc.id=l.creditor WHERE (l.debtor=$1 OR l.creditor=$1) AND ($2::text IS NULL OR l.group_id=$2)
      GROUP BY l.group_id,l.debtor,l.creditor,ud.name,uc.name HAVING sum(l.cents)<>0`, [me, lim]);
    const trash = lim ? [] : await db.q(`SELECT g.id, g.name, g.deleted_at AS "deletedAt", u.name AS "by" FROM members m JOIN groups g ON g.id=m.group_id JOIN users u ON u.id=g.deleted_by WHERE m.user_id=$1 AND g.deleted_at IS NOT NULL AND ${CAN_RESTORE} ORDER BY g.deleted_at DESC`, [me]);
    // Arquivado com dinheiro em aberto volta para a lista sozinho.
    return c.json({ groups: groups.map((g) => ({ ...g, archived: g.archived && !debts.some((d) => d.groupId === g.id) })), debts, trash });
  });
  api.get('/pulse', async (c) => {
    const me = c.get('user').id;
    const r = await db.q('SELECT g.id, g.rev FROM members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=$1 AND g.deleted_at IS NULL AND ($2::text IS NULL OR g.id=$2)', [me, c.get('lim')]);
    const [n] = await db.q('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [me]);
    return c.json({ revs: Object.fromEntries(r.map((x) => [x.id, x.rev])), unread: n.n });
  });

  // ---------- acesso ao grupo ----------
  async function member(t: Q, gid: string, me: string) {
    const [m] = await t.q('SELECT m.*, g.deleted_at FROM members m JOIN groups g ON g.id=m.group_id WHERE m.group_id=$1 AND m.user_id=$2', [gid, me]);
    if (!m) throw notFound('Grupo não encontrado.');
    if (m.deleted_at) throw new ApiError(410, 'grupo_excluido', 'Este grupo foi excluído.');
    return m;
  }
  /** Toda escrita passa por aqui: trava o grupo, confere quem é a pessoa e o que ela pode. */
  async function mutate<T>(c: C, need: 'admin' | 'membro' | 'parte', fn: (x: Mut) => Promise<T>, opt: { closedOk?: boolean } = {}): Promise<T> {
    const gid = c.req.param('gid')!, u = c.get('user'), push: PushJob[] = [];
    const r = await db.tx(async (t) => {
      const [g] = await t.q('SELECT * FROM groups WHERE id=$1 FOR UPDATE', [gid]);
      if (!g) throw notFound('Grupo não encontrado.');
      const m = await member(t, gid, u.id);
      if (need !== 'parte' && !m.active) throw forbidden('Você não faz mais parte deste grupo. Ainda pode acertar suas contas.');
      if (need === 'admin' && m.role !== 'admin') throw forbidden('Só administradores podem mudar isso.');
      if (g.status === 'quitado' && !opt.closedOk) throw conflict('grupo_quitado', 'Este grupo está quitado. Um administrador pode reabrir.');
      const out = await fn({ t, g, m, me: u.id, name: u.name, push, admin: m.role === 'admin' && m.active && !c.get('lim') });
      await t.q('UPDATE groups SET rev=rev+1 WHERE id=$1', [gid]);
      return out;
    });
    flush(push).catch(() => {});
    return r;
  }
  const activeIds = async (t: Q, g: string) => (await t.q('SELECT user_id FROM members WHERE group_id=$1 AND active ORDER BY pos', [g])).map((r) => r.user_id as string);
  const needMember = async (t: Q, g: string, id: unknown, label: string) => {
    if (typeof id !== 'string' || !(await activeIds(t, g)).includes(id)) throw bad(`${label} precisa ser alguém ativo no grupo.`);
    return id;
  };
  const ok = (c: C, extra: Row = {}) => c.json({ ok: true, ...extra });

  api.post('/groups', async (c) => {
    const b = await body(c), me = c.get('user').id, id = uid();
    await limit(db, `grp:${me}`, 20, DAY);
    const name = str(b.name, 'o nome do grupo', 60);
    if (!(b.type in GROUP_TYPES)) throw bad('Escolha o tipo do grupo.');
    const sd = b.startDate || null, ed = b.endDate || null;
    if ((sd && !isDate(sd)) || (ed && !isDate(ed)) || (sd && ed && ed < sd)) throw bad('Confira as datas.');
    const feats = Array.isArray(b.features) ? b.features.filter((f: string) => f in FEATURES) : [];
    const cats: { slug: string; name: string }[] = [];
    for (const x of Array.isArray(b.categories) ? b.categories.slice(0, 30) : []) {
      if (typeof x === 'string' && x in CATEGORIES) cats.push({ slug: x, name: CATEGORIES[x] });
      else if (x && typeof x === 'object') { const n = str((x as Row).name, 'o nome da categoria', 30); cats.push({ slug: 'p-' + uid().slice(0, 8), name: n }); }
    }
    if (!cats.some((x) => x.slug === 'outros')) cats.push({ slug: 'outros', name: 'Outros' });
    const uniq = [...new Map(cats.map((x) => [x.slug, x])).values()];
    await db.tx(async (t) => {
      await t.q('INSERT INTO groups(id,name,type,start_date,end_date,features,created_by,is_demo) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)', [id, name, b.type, sd, ed, J(feats), me, c.get('user').is_demo]);
      await t.q(`INSERT INTO members(group_id,user_id,role,pos) VALUES ($1,$2,'admin',0)`, [id, me]);
      for (const [i, x] of uniq.entries()) await t.q('INSERT INTO categories(id,group_id,slug,name,pos) VALUES ($1,$2,$3,$4,$5)', [uid(), id, x.slug, x.name, i]);
      await audit(t, id, me, 'grupo_criado', 'grupo', id, null, { name, type: b.type, categorias: uniq.map((x) => x.name), recursos: feats });
    });
    return c.json({ id }, 201);
  });

  api.get('/groups/:gid', async (c) => {
    const gid = c.req.param('gid'), me = c.get('user').id, m = await member(db, gid, me);
    const [g] = await db.q('SELECT * FROM groups WHERE id=$1', [gid]);
    const members = await db.q(`SELECT u.id, u.name, m.role, m.active, m.can_add AS "canAdd", m.can_edit_own AS "canEditOwn", m.pos, (u.pix_enc IS NOT NULL) AS "hasPix"
      FROM members m JOIN users u ON u.id=m.user_id WHERE m.group_id=$1 ORDER BY m.pos`, [gid]);
    const shares = await db.q('SELECT s.expense_id, s.user_id, s.cents FROM expense_shares s JOIN expenses e ON e.id=s.expense_id JOIN members m ON m.group_id=e.group_id AND m.user_id=s.user_id WHERE e.group_id=$1 ORDER BY m.pos', [gid]);
    const by = new Map<string, Row[]>();
    for (const s of shares) (by.get(s.expense_id) ?? by.set(s.expense_id, []).get(s.expense_id)!).push({ userId: s.user_id, cents: s.cents });
    let expenses = (await db.q(`SELECT id, client_id AS "clientId", kind, payer_id AS "payerId", created_by AS "createdBy", description, cents, date, category_id AS "categoryId", split,
      attachment_id AS "attachmentId", source, status, version, created_at AS "createdAt", updated_at AS "updatedAt" FROM expenses WHERE group_id=$1 ORDER BY date DESC, created_at DESC`, [gid])).map((e): Row => ({ ...e, shares: by.get(e.id) ?? [] }));
    let ledger = await db.q(`SELECT id::int AS id, debtor, creditor, cents, kind, expense_id AS "expenseId", ref_id AS "refId", note, created_at AS "createdAt" FROM ledger WHERE group_id=$1 ORDER BY id`, [gid]);
    let payments = (await db.q(`SELECT id, debtor, creditor, cents, status, proof_id AS "proofId", note, reason, created_at AS "createdAt", resolved_at AS "resolvedAt" FROM payments WHERE group_id=$1 ORDER BY created_at DESC`, [gid]))
      .map((p): Row => (p.debtor === me || p.creditor === me ? p : { ...p, proofId: null, note: '', reason: '' }));
    let proposals: Row[] = await db.q(`SELECT p.id, p.a, p.b, p.owed_ab AS "owedAB", p.owed_ba AS "owedBA", p.cents, p.status, p.reason, p.created_at AS "createdAt", p.resolved_at AS "resolvedAt",
      (SELECT jsonb_agg(jsonb_build_object('userId',x.user_id,'at',x.at) ORDER BY x.at) FROM proposal_approvals x WHERE x.proposal_id=p.id) AS approvals FROM proposals p WHERE group_id=$1 ORDER BY created_at DESC`, [gid]);
    const base = { id: g.id, name: g.name, type: g.type, startDate: g.start_date, endDate: g.end_date, status: g.status, features: g.features, rev: g.rev, demo: g.is_demo, myRole: m.role, active: m.active, archived: m.archived, canAdd: m.can_add || m.role === 'admin', canEditOwn: m.can_edit_own || m.role === 'admin' };
    const categories = await db.q('SELECT id, slug, name, active FROM categories WHERE group_id=$1 ORDER BY pos', [gid]);
    if (!m.active) { // quem saiu só enxerga o que é seu
      const mine = (d: string, cr2: string) => d === me || cr2 === me;
      expenses = expenses.filter((e) => e.payerId === me || e.createdBy === me || e.shares.some((s: Row) => s.userId === me));
      ledger = ledger.filter((l) => mine(l.debtor, l.creditor)); payments = payments.filter((p) => mine(p.debtor, p.creditor)); proposals = proposals.filter((p) => mine(p.a, p.b));
      return c.json({ ...base, members, categories, expenses, ledger, payments, proposals, subgroups: [], budget: [], shopping: [], checklist: [], plans: [], estimates: [], invites: [] });
    }
    const [subgroups, budget, shopping, checklist, plans, estimates, invites] = await Promise.all([
      db.q('SELECT id, name, member_ids AS "memberIds" FROM subgroups WHERE group_id=$1 ORDER BY created_at', [gid]),
      db.q('SELECT category_id AS "categoryId", cents FROM budget_lines WHERE group_id=$1', [gid]),
      db.q('SELECT id, name, qty, owner_id AS "ownerId", category_id AS "categoryId", est_cents AS "estCents", expense_id AS "expenseId" FROM shopping_items WHERE group_id=$1 ORDER BY created_at', [gid]),
      db.q('SELECT id, text, owner_id AS "ownerId", done_by AS "doneBy" FROM checklist_items WHERE group_id=$1 ORDER BY created_at', [gid]),
      db.q('SELECT id, kind, name, data FROM plans WHERE group_id=$1 ORDER BY created_at', [gid]),
      db.q('SELECT id, version, data, summary, created_by AS "createdBy", created_at AS "createdAt" FROM estimates WHERE group_id=$1 ORDER BY version DESC LIMIT 10', [gid]),
      m.role === 'admin' ? db.q('SELECT id, token, created_at AS "createdAt", expires_at AS "expiresAt", uses FROM invites WHERE group_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC', [gid]) : Promise.resolve([]),
    ]);
    const conv = await db.q('SELECT source_key AS k, expense_id AS e FROM conversions WHERE group_id=$1', [gid]);
    return c.json({ ...base, members, categories, expenses, ledger, payments, proposals, subgroups, budget, shopping, checklist, plans, estimates, invites, conversions: Object.fromEntries(conv.map((x) => [x.k, x.e])) });
  });
  api.get('/groups/:gid/history', async (c) => {
    const gid = c.req.param('gid'), m = await member(db, gid, c.get('user').id);
    if (!m.active) throw forbidden();
    return c.json(await db.q(`SELECT a.id::int AS id, a.actor, u.name AS "actorName", a.action, a.entity, a.entity_id AS "entityId", a.before, a.after, a.at FROM audit a JOIN users u ON u.id=a.actor WHERE a.group_id=$1 ORDER BY a.id DESC LIMIT 300`, [gid]));
  });

  // ---------- configuração (somente administradores) ----------
  api.patch('/groups/:gid', async (c) => {
    const b = await body(c);
    await mutate(c, 'admin', async ({ t, g, me }) => {
      const n = { name: b.name !== undefined ? str(b.name, 'o nome', 60) : g.name, start_date: b.startDate !== undefined ? b.startDate || null : g.start_date, end_date: b.endDate !== undefined ? b.endDate || null : g.end_date };
      if ((n.start_date && !isDate(n.start_date)) || (n.end_date && !isDate(n.end_date)) || (n.start_date && n.end_date && n.end_date < n.start_date)) throw bad('Confira as datas.');
      await t.q('UPDATE groups SET name=$2,start_date=$3,end_date=$4 WHERE id=$1', [g.id, n.name, n.start_date, n.end_date]);
      await audit(t, g.id, me, 'grupo_editado', 'grupo', g.id, { name: g.name, start_date: g.start_date, end_date: g.end_date }, n);
    });
    return ok(c);
  });
  api.put('/groups/:gid/features', async (c) => {
    const b = await body(c);
    await mutate(c, 'admin', async ({ t, g, me }) => {
      const f = Array.isArray(b.features) ? [...new Set(b.features.filter((x: string) => x in FEATURES))] : [];
      await t.q('UPDATE groups SET features=$2::jsonb WHERE id=$1', [g.id, J(f)]);
      await audit(t, g.id, me, 'recursos_alterados', 'grupo', g.id, g.features, f);
    });
    return ok(c);
  });
  api.post('/groups/:gid/categories', async (c) => {
    const b = await body(c);
    const id = await mutate(c, 'admin', async ({ t, g, me }) => {
      const slug = typeof b.slug === 'string' && b.slug in CATEGORIES ? b.slug : null;
      const name = slug ? CATEGORIES[slug] : str(b.name, 'o nome da categoria', 30);
      const all = await t.q('SELECT * FROM categories WHERE group_id=$1', [g.id]);
      if (all.length >= 40) throw bad('Limite de 40 categorias por grupo.');
      const hit = all.find((x) => x.slug === slug || x.name.toLowerCase() === name.toLowerCase());
      if (hit) { // reativar, nunca duplicar
        if (!hit.active) { await t.q('UPDATE categories SET active=true WHERE id=$1', [hit.id]); await audit(t, g.id, me, 'categoria_reativada', 'categoria', hit.id, { active: false }, { active: true, name: hit.name }); }
        return hit.id;
      }
      const nid = uid();
      await t.q('INSERT INTO categories(id,group_id,slug,name,pos) VALUES ($1,$2,$3,$4,$5)', [nid, g.id, slug ?? 'p-' + nid.slice(0, 8), name, all.length]);
      await audit(t, g.id, me, 'categoria_criada', 'categoria', nid, null, { name });
      return nid;
    });
    return ok(c, { id });
  });
  api.patch('/groups/:gid/categories/:id', async (c) => {
    const b = await body(c);
    await mutate(c, 'admin', async ({ t, g, me }) => {
      const [k] = await t.q('SELECT * FROM categories WHERE id=$1 AND group_id=$2', [c.req.param('id'), g.id]);
      if (!k) throw notFound();
      const active = typeof b.active === 'boolean' ? b.active : k.active, name = b.name !== undefined ? str(b.name, 'o nome', 30) : k.name;
      if (!active && !(await t.q('SELECT 1 FROM categories WHERE group_id=$1 AND active AND id<>$2', [g.id, k.id])).length) throw bad('O grupo precisa de pelo menos uma categoria ativa.');
      await t.q('UPDATE categories SET active=$2,name=$3 WHERE id=$1', [k.id, active, name]);
      await audit(t, g.id, me, active === k.active ? 'categoria_editada' : active ? 'categoria_reativada' : 'categoria_desativada', 'categoria', k.id, { active: k.active, name: k.name }, { active, name });
    });
    return ok(c);
  });
  api.post('/groups/:gid/invites', async (c) => {
    const r = await mutate(c, 'admin', async ({ t, g, me }) => {
      const id = uid(), token = newToken();
      await t.q(`INSERT INTO invites(id,group_id,token,created_by,expires_at) VALUES ($1,$2,$3,$4,now()+interval '30 days')`, [id, g.id, token, me]);
      await audit(t, g.id, me, 'convite_criado', 'convite', id, null, { validade: '30 dias' });
      return { id, token };
    });
    return c.json(r, 201);
  });
  api.delete('/groups/:gid/invites/:id', async (c) => {
    await mutate(c, 'admin', async ({ t, g, me }) => {
      const r = await t.q('UPDATE invites SET revoked_at=now() WHERE id=$1 AND group_id=$2 AND revoked_at IS NULL RETURNING id', [c.req.param('id'), g.id]);
      if (r.length) await audit(t, g.id, me, 'convite_revogado', 'convite', r[0].id, null, null);
    });
    return ok(c);
  });
  /** O convite cria um membro novo com a identidade de quem está na sessão. Nunca entrega a identidade de outro. */
  api.post('/invites/:token/join', async (c) => {
    const u = c.get('user'), push: PushJob[] = [];
    await limit(db, `ent:${u.id}`, 20, 3600);
    const gid = await db.tx(async (t) => {
      const [i] = await t.q(`SELECT i.id, i.group_id FROM invites i JOIN groups g ON g.id=i.group_id AND g.deleted_at IS NULL WHERE i.token=$1 AND i.revoked_at IS NULL AND i.expires_at>now()`, [c.req.param('token')]);
      if (!i) throw new ApiError(410, 'convite', 'Este convite não vale mais. Peça um link novo.');
      const [g] = await t.q('SELECT * FROM groups WHERE id=$1 FOR UPDATE', [i.group_id]);
      const [m] = await t.q('SELECT * FROM members WHERE group_id=$1 AND user_id=$2', [g.id, u.id]);
      if (m?.active) return g.id;
      if (g.status !== 'ativo') throw conflict('grupo_fechado', 'Este grupo está encerrando as contas e não recebe mais gente.');
      if (m) throw forbidden('Você saiu deste grupo. Peça a um administrador para reativar seu acesso.');
      const [n] = await t.q('SELECT count(*)::int AS n FROM members WHERE group_id=$1', [g.id]);
      if (n.n >= 60) throw bad('O grupo chegou ao limite de 60 pessoas.');
      await t.q('INSERT INTO members(group_id,user_id,pos) VALUES ($1,$2,$3)', [g.id, u.id, n.n]);
      await t.q('UPDATE invites SET uses=uses+1 WHERE id=$1', [i.id]);
      await t.q('UPDATE groups SET rev=rev+1 WHERE id=$1', [g.id]);
      await audit(t, g.id, u.id, 'membro_entrou', 'membro', u.id, null, { name: u.name });
      const adm = (await t.q(`SELECT user_id FROM members WHERE group_id=$1 AND role='admin' AND active`, [g.id])).map((x) => x.user_id);
      await notify(t, push, adm, g.id, { type: 'grupo', title: `${u.name} entrou em ${g.name}`, body: 'Já dá para dividir despesas juntos.', link: `/g/${g.id}`, dedupe: `entrou:${g.id}:${u.id}` });
      return g.id;
    });
    flush(push).catch(() => {});
    return ok(c, { id: gid });
  });
  api.patch('/groups/:gid/members/:uid', async (c) => {
    const b = await body(c), target = c.req.param('uid');
    await mutate(c, 'admin', async ({ t, g, me }) => {
      const [m] = await t.q('SELECT * FROM members WHERE group_id=$1 AND user_id=$2', [g.id, target]);
      if (!m) throw notFound();
      const n = { role: b.role === 'admin' || b.role === 'membro' ? b.role : m.role, active: typeof b.active === 'boolean' ? b.active : m.active,
        can_add: typeof b.canAdd === 'boolean' ? b.canAdd : m.can_add, can_edit_own: typeof b.canEditOwn === 'boolean' ? b.canEditOwn : m.can_edit_own };
      if (!n.active) n.role = 'membro';
      if (m.role === 'admin' && n.role !== 'admin' && !(await t.q(`SELECT 1 FROM members WHERE group_id=$1 AND role='admin' AND active AND user_id<>$2`, [g.id, target])).length) throw conflict('ultimo_admin', 'O grupo precisa de pelo menos um administrador.');
      await t.q('UPDATE members SET role=$3,active=$4,can_add=$5,can_edit_own=$6,left_at=CASE WHEN $4 THEN NULL ELSE coalesce(left_at,now()) END WHERE group_id=$1 AND user_id=$2', [g.id, target, n.role, n.active, n.can_add, n.can_edit_own]);
      const act = n.active !== m.active ? (n.active ? 'membro_reativado' : 'membro_removido') : 'permissao_alterada';
      await audit(t, g.id, me, act, 'membro', target, { role: m.role, active: m.active, can_add: m.can_add, can_edit_own: m.can_edit_own }, n);
    });
    return ok(c);
  });
  api.post('/groups/:gid/members/:uid/reconnect', async (c) => {
    const target = c.req.param('uid');
    await limit(db, `reco:${c.get('user').id}`, 10, DAY, 'Você já criou muitos links hoje. Tente amanhã.');
    const r = await mutate(c, 'admin', async ({ t, g, me, name, push }) => {
      if (target === me) throw bad('Para a sua própria conta, gere um código novo no seu perfil.');
      await member(t, g.id, target);
      const [u] = await t.q('SELECT name, reconnect_blocked_until > now() AS blocked FROM users WHERE id=$1', [target]);
      if (u.blocked) throw conflict('bloqueado', `${u.name} bloqueou links de reconexão. Falem pessoalmente.`);
      await t.q('UPDATE reconnects SET revoked_at=now() WHERE group_id=$1 AND user_id=$2 AND used_at IS NULL AND revoked_at IS NULL', [g.id, target]);
      const id = uid(), token = newToken();
      await t.q(`INSERT INTO reconnects(id,group_id,user_id,token_hash,created_by,expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '2 hours')`, [id, g.id, target, sha(token), me]);
      await audit(t, g.id, me, 'link_reconexao', 'membro', target, null, { validade: '2 horas' });
      await notify(t, push, [target], g.id, { type: 'grupo', title: `${name} criou um link para entrar na sua conta`, body: 'Serve para quem perdeu o código. Se não foi você que pediu, bloqueie na tela inicial.', link: '/', dedupe: `reco-novo:${id}` });
      return { token };
    }, { closedOk: true });
    return c.json(r, 201);
  });
  api.post('/groups/:gid/leave', async (c) => {
    await mutate(c, 'membro', async ({ t, g, me, m }) => {
      if ((await activeIds(t, g.id)).length === 1) throw conflict('sozinho', 'Só você está no grupo. Em vez de sair, exclua ou arquive.');
      if (m.role === 'admin' && !(await t.q(`SELECT 1 FROM members WHERE group_id=$1 AND role='admin' AND active AND user_id<>$2`, [g.id, me])).length) throw conflict('ultimo_admin', 'Antes de sair, torne outra pessoa administradora.');
      await t.q(`UPDATE members SET active=false, role='membro', left_at=now() WHERE group_id=$1 AND user_id=$2`, [g.id, me]);
      await audit(t, g.id, me, 'membro_saiu', 'membro', me, { active: true }, { active: false });
    }, { closedOk: true });
    return ok(c);
  });
  api.post('/groups/:gid/archive', async (c) => {
    const b = await body(c);
    await mutate(c, 'parte', async ({ t, g, me }) => {
      if (b.archived) {
        const s = await openItems(t, g.id);
        if (s.debts.some((d) => d.debtor === me || d.creditor === me)) throw conflict('pendencias', 'Você ainda tem valores em aberto neste grupo. Acerte antes de arquivar.');
      }
      await t.q('UPDATE members SET archived=$3 WHERE group_id=$1 AND user_id=$2', [g.id, me, !!b.archived]);
    }, { closedOk: true });
    return ok(c);
  });
  /**
   * Excluir vale para todo mundo, então só um administrador pode e só sem despesas ativas.
   * O grupo fica 30 dias recuperável. Quem ainda tiver valor em aberto é avisado e pode trazê-lo de volta.
   */
  api.delete('/groups/:gid', async (c) => {
    await mutate(c, 'admin', async ({ t, g, me, name, push }) => {
      const [n] = await t.q(`SELECT count(*)::int AS n FROM expenses WHERE group_id=$1 AND status='ativa'`, [g.id]);
      if (n.n) throw conflict('tem_despesas', 'Este grupo tem despesas. Para excluir um teste, cancele as despesas antes. Um grupo de verdade pode ser quitado e arquivado.', { count: n.n });
      const s = await openItems(t, g.id);
      if (s.payments) throw conflict('pagamento_pendente', 'Há um pagamento aguardando confirmação. Resolva antes de excluir.');
      await t.q('UPDATE groups SET deleted_at=now(), deleted_by=$2 WHERE id=$1', [g.id, me]);
      await t.q('DELETE FROM notifications WHERE group_id=$1', [g.id]);
      await audit(t, g.id, me, 'grupo_excluido', 'grupo', g.id, null, { dividas: s.debts.length });
      const owed = new Set(s.debts.flatMap((d) => [d.debtor, d.creditor]));
      for (const u of new Set([...(await activeIds(t, g.id)), ...owed])) if (u !== me) await notify(t, push, [u], null, { type: 'grupo', title: `${name} excluiu o grupo ${g.name}`,
        body: owed.has(u) ? `Você tem valor em aberto nele. Se não concorda, traga o grupo de volta na tela inicial em até ${TRASH_DAYS} dias.` : 'Ele não tinha despesas ativas.', link: '/', dedupe: `exc:${g.id}:${g.rev}` });
    }, { closedOk: true });
    return ok(c);
  });
  api.post('/groups/:gid/restore', async (c) => {
    const gid = c.req.param('gid'), u = c.get('user'), push: PushJob[] = [];
    await db.tx(async (t) => {
      const [g] = await t.q('SELECT * FROM groups WHERE id=$1 FOR UPDATE', [gid]);
      const [m] = await t.q('SELECT user_id FROM members WHERE group_id=$1 AND user_id=$2', [gid, u.id]);
      if (!g || !m) throw notFound('Grupo não encontrado.');
      if (!g.deleted_at) return;
      if (!(await t.q(`SELECT 1 FROM members m WHERE m.group_id=$1 AND m.user_id=$2 AND ${CAN_RESTORE}`, [gid, u.id])).length) throw forbidden('Só administradores ou quem tem valor em aberto podem trazer o grupo de volta.');
      await t.q('UPDATE groups SET deleted_at=NULL, deleted_by=NULL, rev=rev+1 WHERE id=$1', [gid]);
      await audit(t, gid, u.id, 'grupo_restaurado', 'grupo', gid, null, null);
      await notify(t, push, (await activeIds(t, gid)).filter((x) => x !== u.id), gid, { type: 'grupo', title: `${u.name} trouxe de volta o grupo ${g.name}`, body: 'Ele está na sua lista de novo.', link: `/g/${gid}`, dedupe: `volta:${gid}:${g.rev}` });
    });
    flush(push).catch(() => {});
    return ok(c);
  });
  api.post('/groups/:gid/subgroups', async (c) => {
    const b = await body(c);
    const id = await mutate(c, 'membro', async ({ t, g, me }) => {
      const act = await activeIds(t, g.id), ids = act.filter((x) => Array.isArray(b.memberIds) && b.memberIds.includes(x)), name = str(b.name, 'o nome do subgrupo', 30);
      if (!ids.length) throw bad('Escolha quem faz parte do subgrupo.');
      if (b.id) {
        const [old] = await t.q('SELECT * FROM subgroups WHERE id=$1 AND group_id=$2', [b.id, g.id]);
        if (!old) throw notFound();
        await t.q('UPDATE subgroups SET name=$2,member_ids=$3::jsonb WHERE id=$1', [old.id, name, J(ids)]);
        await audit(t, g.id, me, 'subgrupo_editado', 'subgrupo', old.id, { name: old.name, ids: old.member_ids }, { name, ids });
        return old.id;
      }
      if ((await t.q('SELECT 1 FROM subgroups WHERE group_id=$1', [g.id])).length >= 30) throw bad('Limite de 30 subgrupos.');
      const nid = uid();
      await t.q('INSERT INTO subgroups(id,group_id,name,member_ids) VALUES ($1,$2,$3,$4::jsonb)', [nid, g.id, name, J(ids)]);
      await audit(t, g.id, me, 'subgrupo_criado', 'subgrupo', nid, null, { name, ids });
      return nid;
    });
    return ok(c, { id });
  });
  api.delete('/groups/:gid/subgroups/:id', async (c) => {
    await mutate(c, 'membro', async ({ t, g, me }) => {
      const r = await t.q('DELETE FROM subgroups WHERE id=$1 AND group_id=$2 RETURNING name', [c.req.param('id'), g.id]);
      if (r.length) await audit(t, g.id, me, 'subgrupo_removido', 'subgrupo', c.req.param('id'), { name: r[0].name }, null);
    });
    return ok(c);
  });

  // ---------- anexos privados ----------
  async function saveFile(t: Q, g: string, me: string, kind: 'nota' | 'comprovante', f: unknown) {
    if (!(f instanceof File) || !f.size) throw bad('Escolha um arquivo.');
    if (f.size > 8 * 1024 * 1024) throw new ApiError(413, 'grande', 'O arquivo passa do limite de 8 MB.');
    const b = new Uint8Array(await f.arrayBuffer()), mime = sniff(b);
    if (!mime) throw new ApiError(415, 'formato', 'Use uma imagem JPG, PNG ou WebP, ou um PDF.');
    const h = sha(b);
    const [dup] = await t.q('SELECT id FROM attachments WHERE group_id=$1 AND owner_id=$2 AND kind=$3 AND sha256=$4 LIMIT 1', [g, me, kind, h]);
    if (dup && kind === 'nota') return dup.id as string;
    const [q] = await t.q('SELECT coalesce(sum(size),0)::int AS s FROM attachments WHERE group_id=$1', [g]);
    if (q.s + b.length > 80 * 1024 * 1024) throw new ApiError(413, 'cota', 'O grupo chegou ao limite de 80 MB em anexos.');
    const id = uid();
    await t.q('INSERT INTO attachments(id,group_id,owner_id,kind,mime,size,sha256,bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [id, g, me, kind, mime, b.length, h, Buffer.from(b)]);
    return id;
  }
  api.post('/groups/:gid/attachments', async (c) => {
    await limit(db, `up:${c.get('user').id}`, 40, 600);
    const f = await c.req.parseBody();
    return ok(c, { id: await mutate(c, 'membro', ({ t, g, me }) => saveFile(t, g.id, me, 'nota', f.file)) });
  });
  api.get('/attachments/:id', async (c) => {
    const me = c.get('user').id, id = c.req.param('id');
    const [a] = await db.q('SELECT a.id,a.group_id,a.owner_id,a.kind,a.mime,m.active FROM attachments a JOIN groups g ON g.id=a.group_id AND g.deleted_at IS NULL JOIN members m ON m.group_id=a.group_id AND m.user_id=$2 WHERE a.id=$1', [id, me]);
    if (a && c.get('lim') && (a.group_id !== c.get('lim') || a.kind === 'comprovante')) throw notFound('Arquivo não encontrado.');
    let allow = !!a && a.owner_id === me;
    if (a && a.kind === 'comprovante') allow = (await db.q('SELECT 1 FROM payments WHERE proof_id=$1 AND (debtor=$2 OR creditor=$2)', [id, me])).length > 0;
    else if (a && !allow) allow = (await db.q('SELECT 1 FROM expenses e WHERE e.attachment_id=$1 AND ($3 OR e.payer_id=$2 OR EXISTS (SELECT 1 FROM expense_shares s WHERE s.expense_id=e.id AND s.user_id=$2))', [id, me, a.active])).length > 0;
    if (!allow) throw notFound('Arquivo não encontrado.'); // mesma resposta para "não existe" e "não é seu"
    const [f] = await db.q('SELECT bytes FROM attachments WHERE id=$1', [id]);
    c.header('Content-Type', a.mime); c.header('Cache-Control', 'private, no-store');
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    c.header('Content-Disposition', `inline; filename="anexo.${a.mime.split('/')[1]}"`);
    return c.body(new Uint8Array(f.bytes) as any);
  });

  // ---------- despesas ----------
  type Exp = { kind: string; payer: string; description: string; cents: number; date: string; category: string; split: SplitInput; attachment: string | null; shares: { userId: string; cents: number }[] };
  async function readExpense(x: Mut, b: Row, old?: Row): Promise<Exp> {
    const { t, g, me } = x;
    const all = await t.q('SELECT user_id, active FROM members WHERE group_id=$1 ORDER BY pos', [g.id]);
    const before = new Set<string>(old ? [old.payer_id, ...(await t.q('SELECT user_id FROM expense_shares WHERE expense_id=$1', [old.id])).map((r) => r.user_id)] : []);
    const order = all.filter((m) => m.active || before.has(m.user_id)).map((m) => m.user_id as string);
    if (!order.includes(b.payerId)) throw bad('Quem pagou precisa ser alguém ativo no grupo.');
    if (!isDate(b.date)) throw bad('Informe uma data válida.');
    const [cat] = await t.q('SELECT * FROM categories WHERE id=$1 AND group_id=$2', [String(b.categoryId ?? ''), g.id]);
    if (!cat) throw bad('Escolha uma categoria do grupo.');
    if (!cat.active && old?.category_id !== cat.id) throw new ApiError(422, 'categoria_desativada', `A categoria "${cat.name}" foi desativada. Escolha outra para salvar.`, { categoryId: cat.id });
    const cents = int(b.cents, 'valor', 1, MAX_CENTS);
    if (!b.split || typeof b.split !== 'object' || JSON.stringify(b.split).length > 20000) throw bad('Regra de divisão inválida.');
    let r; try { r = computeSplit(cents, b.split as SplitInput, order); } catch { throw bad('Regra de divisão inválida.'); }
    if (!r.ok) throw bad(r.error, { diff: r.diff });
    let att: string | null = null;
    if (b.attachmentId) {
      const [a] = await t.q(`SELECT owner_id FROM attachments WHERE id=$1 AND group_id=$2 AND kind='nota'`, [String(b.attachmentId), g.id]);
      if (!a || (a.owner_id !== me && old?.attachment_id !== b.attachmentId)) throw bad('Anexo inválido.');
      att = b.attachmentId;
    }
    return { kind: old?.kind ?? (b.kind === 'reembolso' ? 'reembolso' : 'despesa'), payer: b.payerId, description: str(b.description, 'a descrição', 80), cents, date: b.date, category: cat.id, split: b.split as SplitInput, attachment: att, shares: r.shares };
  }
  const saveShares = async (t: Q, id: string, s: Exp['shares']) => {
    await t.q('DELETE FROM expense_shares WHERE expense_id=$1', [id]);
    for (const x of s) await t.q('INSERT INTO expense_shares(expense_id,user_id,cents) VALUES ($1,$2,$3)', [id, x.userId, x.cents]);
  };
  const view = (e: Exp) => ({ tipo: e.kind, pagador: e.payer, descricao: e.description, cents: e.cents, data: e.date, categoria: e.category, divisao: e.split, cotas: e.shares, anexo: e.attachment });
  async function linkSource(x: Mut, id: string, s: Row | null) {
    if (!s) return null;
    const { t, g } = x;
    if (s.type === 'lista') {
      const ids = [...new Set(Array.isArray(s.ids) ? s.ids.map(String) : [])];
      if (!ids.length || ids.length > 100) throw bad('Escolha os itens da lista.');
      const r = await t.q('UPDATE shopping_items SET expense_id=$1 WHERE group_id=$2 AND id = ANY($3::text[]) AND expense_id IS NULL RETURNING id', [id, g.id, ids]);
      if (r.length !== ids.length) throw conflict('ja_convertido', 'Um dos itens já virou despesa ou saiu da lista. Atualize e confira.');
      return { type: 'lista', ids };
    }
    if (['carro_combustivel', 'carro_pedagio', 'estadia'].includes(s.type)) {
      const [p] = await t.q('SELECT id FROM plans WHERE id=$1 AND group_id=$2', [String(s.id), g.id]);
      if (!p) throw notFound('Previsão não encontrada.');
      const r = await t.q('INSERT INTO conversions(source_key,group_id,expense_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING source_key', [`${s.type}:${p.id}`, g.id, id]);
      if (!r.length) throw conflict('ja_convertido', 'Esta previsão já virou despesa.');
      return { type: s.type, id: p.id };
    }
    throw bad('Origem inválida.');
  }
  async function similar(t: Q, g: string, e: Exp, exceptId = '') {
    const rows = await t.q(`SELECT e.id, e.description, e.cents, e.date, e.payer_id AS "payerId", e.created_by AS "createdBy", e.attachment_id, a.sha256 FROM expenses e LEFT JOIN attachments a ON a.id=e.attachment_id
      WHERE e.group_id=$1 AND e.status='ativa' AND e.id<>$2 AND e.kind=$3`, [g, exceptId, e.kind]);
    const h = e.attachment ? (await t.q('SELECT sha256 FROM attachments WHERE id=$1', [e.attachment]))[0]?.sha256 : null;
    return rows.map((r) => {
      const why: string[] = [];
      if (h && r.sha256 === h) why.push('mesmo anexo');
      if (r.cents === e.cents && daysApart(r.date, e.date) <= 1 && (r.payerId === e.payer || same(r.description, e.description))) {
        why.push('mesmo valor', r.date === e.date ? 'mesma data' : 'data próxima');
        if (r.payerId === e.payer) why.push('mesmo pagador');
        if (same(r.description, e.description)) why.push('descrição parecida');
      }
      return why.length ? { id: r.id, description: r.description, cents: r.cents, date: r.date, payerId: r.payerId, why } : null;
    }).filter(Boolean).slice(0, 3);
  }

  api.post('/groups/:gid/expenses', async (c) => {
    const b = await body(c), clientId = str(b.clientId, 'o identificador', 64, 8);
    const r = await mutate(c, 'membro', async (x) => {
      const { t, g, me, m, admin, push } = x;
      // Reenvio da mesma operação devolve o lançamento que já existe.
      const [dup] = await t.q('SELECT id FROM expenses WHERE group_id=$1 AND created_by=$2 AND client_id=$3', [g.id, me, clientId]);
      if (dup) return { id: dup.id, repeated: true };
      if (g.status !== 'ativo') throw conflict('grupo_fechado', 'O grupo está em acerto final e não recebe novas despesas.');
      if (!m.can_add && !admin) throw forbidden('Um administrador desativou seus lançamentos neste grupo.');
      const e = await readExpense(x, b);
      if (!b.confirmDuplicate) {
        const s = await similar(t, g.id, e);
        if (s.length) throw conflict('possivel_duplicata', 'Já existe uma despesa parecida neste grupo.', { similar: s });
      }
      const id = uid();
      await t.q(`INSERT INTO expenses(id,group_id,client_id,kind,payer_id,created_by,description,cents,date,category_id,split,attachment_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)`,
        [id, g.id, clientId, e.kind, e.payer, me, e.description, e.cents, e.date, e.category, J(e.split), e.attachment]);
      const src = await linkSource(x, id, b.source ?? null);
      if (src) await t.q('UPDATE expenses SET source=$2::jsonb WHERE id=$1', [id, J(src)]);
      await saveShares(t, id, e.shares);
      await postExpense(t, push, { id, group_id: g.id, version: 1, description: e.description }, expenseObligations(e.kind, e.payer, e.shares), e.kind === 'reembolso' ? 'reembolso' : 'cota', me);
      await audit(t, g.id, me, e.kind === 'reembolso' ? 'reembolso_criado' : 'despesa_criada', 'despesa', id, null, { ...view(e), origem: src });
      const act = new Set(await activeIds(t, g.id));
      await notify(t, push, [e.payer, ...e.shares.map((s) => s.userId)].filter((u) => u !== me && act.has(u)), g.id, { type: 'despesa', title: `${x.name} lançou ${brl(e.cents)}`, body: `${e.description}, em ${g.name}`, link: `/g/${g.id}/d/${id}`, dedupe: `desp:${id}` });
      return { id, repeated: false };
    });
    return c.json(r, r.repeated ? 200 : 201);
  });

  const editable = async (x: Mut, id: string, version: unknown) => {
    const [e] = await x.t.q('SELECT * FROM expenses WHERE id=$1 AND group_id=$2 FOR UPDATE', [id, x.g.id]);
    if (!e) throw notFound('Despesa não encontrada.');
    if (!x.admin && (e.created_by !== x.me || !x.m.can_edit_own)) throw forbidden('Só quem cadastrou ou um administrador pode mudar esta despesa.');
    if (e.status === 'cancelada') throw conflict('cancelada', 'Esta despesa já foi cancelada.');
    if (version !== e.version) throw conflict('versao', 'Alguém mudou esta despesa enquanto você editava. Confira a versão atual antes de salvar.', { version: e.version });
    return e;
  };
  api.put('/groups/:gid/expenses/:id', async (c) => {
    const b = await body(c);
    await mutate(c, 'membro', async (x) => {
      const { t, g, me, push } = x, old = await editable(x, c.req.param('id'), b.version), e = await readExpense(x, b, old);
      if (!b.confirmDuplicate && (e.cents !== old.cents || e.date !== old.date || e.attachment !== old.attachment_id)) {
        const s = await similar(t, g.id, e, old.id);
        if (s.length) throw conflict('possivel_duplicata', 'Já existe uma despesa parecida neste grupo.', { similar: s });
      }
      const os = (await t.q('SELECT user_id AS "userId", cents FROM expense_shares WHERE expense_id=$1', [old.id])) as Exp['shares'];
      const v = old.version + 1;
      await t.q('UPDATE expenses SET payer_id=$2,description=$3,cents=$4,date=$5,category_id=$6,split=$7::jsonb,attachment_id=$8,version=$9,updated_at=now() WHERE id=$1', [old.id, e.payer, e.description, e.cents, e.date, e.category, J(e.split), e.attachment, v]);
      await saveShares(t, old.id, e.shares);
      await postExpense(t, push, { ...old, description: e.description, version: v }, expenseObligations(e.kind, e.payer, e.shares), 'ajuste', me);
      await audit(t, g.id, me, 'despesa_editada', 'despesa', old.id, view({ kind: old.kind, payer: old.payer_id, description: old.description, cents: old.cents, date: old.date, category: old.category_id, split: old.split, attachment: old.attachment_id, shares: os }), view(e));
      const act = new Set(await activeIds(t, g.id));
      await notify(t, push, [old.payer_id, e.payer, ...os.map((s) => s.userId), ...e.shares.map((s) => s.userId)].filter((u) => u !== me && act.has(u)), g.id,
        { type: 'alteracao', title: `${x.name} alterou "${e.description}"`, body: old.cents === e.cents ? 'A divisão ou os detalhes mudaram.' : `De ${brl(old.cents)} para ${brl(e.cents)}.`, link: `/g/${g.id}/d/${old.id}`, dedupe: `desp:${old.id}:v${v}` });
    });
    return ok(c);
  });
  api.post('/groups/:gid/expenses/:id/cancel', async (c) => {
    const b = await body(c);
    await mutate(c, 'membro', async (x) => {
      const { t, g, me, push } = x, e = await editable(x, c.req.param('id'), b.version), v = e.version + 1;
      await t.q(`UPDATE expenses SET status='cancelada',version=$2,updated_at=now() WHERE id=$1`, [e.id, v]);
      await postExpense(t, push, { ...e, version: v }, new Map(), 'cancelamento', me);
      await t.q('UPDATE shopping_items SET expense_id=NULL WHERE expense_id=$1', [e.id]);
      await t.q('DELETE FROM conversions WHERE expense_id=$1', [e.id]);
      await audit(t, g.id, me, 'despesa_cancelada', 'despesa', e.id, { status: 'ativa', cents: e.cents, descricao: e.description }, { status: 'cancelada', motivo: typeof b.reason === 'string' ? b.reason.slice(0, 200) : '' });
      const act = new Set(await activeIds(t, g.id)), who = (await t.q('SELECT user_id FROM expense_shares WHERE expense_id=$1', [e.id])).map((r) => r.user_id);
      await notify(t, push, [e.payer_id, ...who].filter((u) => u !== me && act.has(u)), g.id, { type: 'alteracao', title: `${x.name} cancelou "${e.description}"`, body: `${brl(e.cents)} saíram das contas.`, link: `/g/${g.id}/d/${e.id}`, dedupe: `desp:${e.id}:v${v}` });
    });
    return ok(c);
  });

  // ---------- pagamentos, Pix e abatimentos ----------
  api.get('/groups/:gid/pix/:uid', async (c) => {
    const gid = c.req.param('gid'), me = c.get('user').id, other = c.req.param('uid');
    await member(db, gid, me); await member(db, gid, other);
    const s = await pairState(db, gid, me, other);
    if (!s.freeAB) throw conflict('sem_divida', 'Não há valor em aberto para pagar a essa pessoa.');
    const cents = c.req.query('cents') ? int(Number(c.req.query('cents')), 'valor', 1, s.freeAB) : s.freeAB;
    const [u] = await db.q('SELECT name, pix_enc FROM users WHERE id=$1', [other]);
    const p = pixOf(u);
    if (!p) return c.json({ configured: false, name: u.name, cents, free: s.freeAB });
    const txid = ('QT' + sha(`${gid}:${me}:${other}`).slice(0, 18)).toUpperCase();
    return c.json({ configured: true, cents, free: s.freeAB, holder: p.name, city: p.city, type: p.type, key: maskKey(p.type, p.key), code: pixPayload({ key: p.key, name: p.name, city: p.city, cents, txid }) });
  });
  api.post('/groups/:gid/payments', async (c) => {
    await limit(db, `up:${c.get('user').id}`, 40, 600);
    const f = await c.req.parseBody();
    const id = await mutate(c, 'parte', async ({ t, g, me, name, push }) => {
      const cid = str(f.clientId, 'o identificador', 64, 8);
      const [dup] = await t.q('SELECT id FROM payments WHERE group_id=$1 AND debtor=$2 AND client_id=$3', [g.id, me, cid]);
      if (dup) return dup.id;
      await member(t, g.id, String(f.creditorId));
      const cents = int(Number(f.cents), 'valor', 1, MAX_CENTS);
      const proof = await saveFile(t, g.id, me, 'comprovante', f.file);
      return createPayment(t, push, g.id, me, name, { creditor: String(f.creditorId), cents, proofId: proof, note: typeof f.note === 'string' ? f.note.slice(0, 200) : '', clientId: cid });
    });
    return c.json({ id }, 201);
  });
  api.post('/groups/:gid/payments/:id/:action', async (c) => {
    const a = c.req.param('action') as any, b = await body(c);
    if (!['confirmar', 'recusar', 'cancelar'].includes(a)) throw notFound();
    await mutate(c, 'parte', ({ t, g, me, push }) => resolvePayment(t, push, g.id, c.req.param('id'), me, a, typeof b.reason === 'string' ? b.reason.trim().slice(0, 200) : ''));
    return ok(c);
  });
  api.post('/groups/:gid/proposals', async (c) => {
    const b = await body(c);
    const id = await mutate(c, 'parte', async ({ t, g, me, name, push }) => { await member(t, g.id, String(b.otherId)); return propose(t, push, g.id, me, name, String(b.otherId), { iOwe: b.iOwe, theyOwe: b.theyOwe }); });
    return c.json({ id }, 201);
  });
  api.post('/groups/:gid/proposals/:id/:action', async (c) => {
    const a = c.req.param('action') as any;
    if (!['aprovar', 'recusar', 'cancelar'].includes(a)) throw notFound();
    const r = await mutate(c, 'parte', ({ t, g, me, push }) => answerProposal(t, push, g.id, c.req.param('id'), me, a));
    if (r === 'invalidada') throw conflict('ja_resolvida', 'Os valores mudaram e a proposta perdeu a validade. Proponha de novo.');
    return ok(c);
  });
  api.post('/groups/:gid/charge', async (c) => {
    const b = await body(c);
    const sent = await mutate(c, 'parte', async ({ t, g, me, name, push }) => {
      const s = await pairState(t, g.id, String(b.debtorId), me);
      if (!s.freeAB) throw conflict('sem_divida', s.ab ? 'Já existe um pagamento aguardando sua confirmação.' : 'Essa pessoa não tem valor em aberto com você.');
      const n = push.length;
      await notify(t, push, [String(b.debtorId)], g.id, { type: 'cobranca', title: `${name} enviou uma cobrança`, body: `${brl(s.freeAB)} em ${g.name}.`, link: `/g/${g.id}/acertos`, dedupe: `cob:${g.id}:${me}:${isoToday()}`, pair: `${pairKey(g.id, me, String(b.debtorId))}>${me}` });
      return push.length > n;
    });
    return ok(c, { sent });
  });

  // ---------- planejamento ----------
  const feature = (g: Row, f: string) => { if (!g.features.includes(f)) throw conflict('recurso_desativado', 'Este recurso está desativado no grupo.'); };
  const catOf = async (t: Q, g: string, id: unknown) => {
    if (!id) return null;
    if (!(await t.q('SELECT 1 FROM categories WHERE id=$1 AND group_id=$2 AND active', [id, g])).length) throw bad('Escolha uma categoria ativa.');
    return id as string;
  };
  api.put('/groups/:gid/budget', async (c) => {
    const b = await body(c);
    await mutate(c, 'membro', async ({ t, g, me }) => {
      feature(g, 'orcamento');
      const old = await t.q('SELECT category_id, cents FROM budget_lines WHERE group_id=$1', [g.id]);
      for (const l of Array.isArray(b.lines) ? b.lines.slice(0, 60) : []) {
        const v = int(l.cents, 'orçamento', 0, MAX_CENTS);
        if (!(await t.q('SELECT 1 FROM categories WHERE id=$1 AND group_id=$2', [l.categoryId, g.id])).length) throw bad('Categoria inválida.');
        if (v) await t.q('INSERT INTO budget_lines VALUES ($1,$2,$3) ON CONFLICT (group_id,category_id) DO UPDATE SET cents=$3', [g.id, l.categoryId, v]);
        else await t.q('DELETE FROM budget_lines WHERE group_id=$1 AND category_id=$2', [g.id, l.categoryId]);
      }
      await audit(t, g.id, me, 'orcamento_alterado', 'orcamento', g.id, old, b.lines);
    });
    return ok(c);
  });
  api.post('/groups/:gid/shopping', async (c) => {
    const b = await body(c);
    const id = await mutate(c, 'membro', async ({ t, g, me }) => {
      feature(g, 'lista');
      const v = [str(b.name, 'o nome do item', 60), typeof b.qty === 'string' && b.qty.trim() ? str(b.qty, 'a quantidade', 20) : '1', b.ownerId ? await needMember(t, g.id, b.ownerId, 'O responsável') : null, await catOf(t, g.id, b.categoryId), b.estCents ? int(b.estCents, 'preço previsto', 1, MAX_CENTS) : null];
      if (b.id) {
        const r = await t.q('UPDATE shopping_items SET name=$3,qty=$4,owner_id=$5,category_id=$6,est_cents=$7 WHERE id=$1 AND group_id=$2 AND expense_id IS NULL RETURNING id', [b.id, g.id, ...v]);
        if (!r.length) throw conflict('ja_convertido', 'Este item já virou despesa.');
        return b.id;
      }
      if ((await t.q('SELECT count(*)::int AS n FROM shopping_items WHERE group_id=$1', [g.id]))[0].n >= 300) throw bad('Limite de 300 itens na lista.');
      const nid = uid();
      await t.q('INSERT INTO shopping_items(id,group_id,name,qty,owner_id,category_id,est_cents,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [nid, g.id, ...v, me]);
      return nid;
    });
    return ok(c, { id });
  });
  api.delete('/groups/:gid/shopping/:id', async (c) => {
    await mutate(c, 'membro', async ({ t, g }) => {
      const [i] = await t.q('SELECT expense_id FROM shopping_items WHERE id=$1 AND group_id=$2', [c.req.param('id'), g.id]);
      if (i?.expense_id) throw conflict('ja_convertido', 'Este item está ligado a uma despesa.');
      await t.q('DELETE FROM shopping_items WHERE id=$1 AND group_id=$2', [c.req.param('id'), g.id]);
    });
    return ok(c);
  });
  api.post('/groups/:gid/checklist', async (c) => {
    const b = await body(c);
    const id = await mutate(c, 'membro', async ({ t, g, me }) => {
      feature(g, 'checklist');
      if (b.id) { await t.q('UPDATE checklist_items SET done_by=$3 WHERE id=$1 AND group_id=$2', [b.id, g.id, b.done ? me : null]); return b.id; }
      if ((await t.q('SELECT count(*)::int AS n FROM checklist_items WHERE group_id=$1', [g.id]))[0].n >= 200) throw bad('Limite de 200 itens.');
      const nid = uid();
      await t.q('INSERT INTO checklist_items(id,group_id,text,owner_id) VALUES ($1,$2,$3,$4)', [nid, g.id, str(b.text, 'o item', 80), b.ownerId ? await needMember(t, g.id, b.ownerId, 'O responsável') : null]);
      return nid;
    });
    return ok(c, { id });
  });
  api.delete('/groups/:gid/checklist/:id', async (c) => { await mutate(c, 'membro', async ({ t, g }) => { await t.q('DELETE FROM checklist_items WHERE id=$1 AND group_id=$2', [c.req.param('id'), g.id]); }); return ok(c); });
  api.post('/groups/:gid/plans', async (c) => {
    const b = await body(c);
    const id = await mutate(c, 'membro', async ({ t, g }) => {
      const act = await activeIds(t, g.id), ids = (v: unknown) => act.filter((x) => Array.isArray(v) && v.includes(x)), d = b.data ?? {}, name = str(b.name, 'o nome', 30);
      let data: Row;
      if (b.kind === 'carro') {
        feature(g, 'carros');
        data = { distM: int(d.distM, 'distância', 0, 20_000_000), includesReturn: !!d.includesReturn, hasReturn: !!d.hasReturn, kmlMil: int(d.kmlMil, 'consumo', 0, 100_000), priceMil: int(d.priceMil, 'preço por litro', 0, 100_000),
          tollOut: int(d.tollOut, 'pedágio da ida', 0, MAX_CENTS), tollBack: int(d.tollBack, 'pedágio da volta', 0, MAX_CENTS), out: ids(d.out), back: ids(d.back) };
        const r = carCost(data as any);
        if (data.out.length + (data.hasReturn ? data.back.length : 0) > 0 && r.uncovered) throw bad(data.out.length ? 'Diga quem vem na volta, ou desmarque a volta.' : 'Diga quem vai na ida.');
      } else if (b.kind === 'estadia') {
        feature(g, 'estadias');
        data = { cents: int(d.cents, 'preço', 0, MAX_CENTS), stays: (Array.isArray(d.stays) ? d.stays : []).filter((s: Row) => act.includes(s.id)).map((s: Row) => {
          if (!isDate(s.in) || !isDate(s.out) || s.out < s.in) throw bad('Confira as datas de entrada e saída.');
          return { id: s.id, in: s.in, out: s.out };
        }) };
      } else throw bad('Tipo inválido.');
      if (b.id) {
        if (!(await t.q('UPDATE plans SET name=$3,data=$4::jsonb WHERE id=$1 AND group_id=$2 RETURNING id', [b.id, g.id, name, J(data)])).length) throw notFound();
        return b.id;
      }
      if ((await t.q('SELECT count(*)::int AS n FROM plans WHERE group_id=$1', [g.id]))[0].n >= 30) throw bad('Limite de 30 previsões.');
      const nid = uid();
      await t.q('INSERT INTO plans(id,group_id,kind,name,data) VALUES ($1,$2,$3,$4,$5::jsonb)', [nid, g.id, b.kind, name, J(data)]);
      return nid;
    });
    return ok(c, { id });
  });
  api.delete('/groups/:gid/plans/:id', async (c) => {
    await mutate(c, 'membro', async ({ t, g }) => {
      if ((await t.q(`SELECT 1 FROM conversions WHERE group_id=$1 AND split_part(source_key,':',2)=$2`, [g.id, c.req.param('id')])).length) throw conflict('ja_convertido', 'Esta previsão já virou despesa. Cancele a despesa antes de remover.');
      await t.q('DELETE FROM plans WHERE id=$1 AND group_id=$2', [c.req.param('id'), g.id]);
    });
    return ok(c);
  });

  // ---------- simulador e assistente ----------
  api.post('/groups/:gid/estimates', async (c) => {
    const b = await body(c), e = cleanEstimate(b.estimate);
    const r = await mutate(c, 'membro', async ({ t, g, me }) => {
      feature(g, 'assistente');
      const cats = await t.q('SELECT * FROM categories WHERE group_id=$1', [g.id]);
      const on = (slug: string) => cats.find((x) => x.slug === slug && x.active);
      e.items = e.items.map((i) => ({ ...i, off: !on(i.category) })); // categoria desativada fica fora do total, sempre
      const res = calcEstimate(e);
      const [v] = await t.q('SELECT coalesce(max(version),0)::int+1 AS v FROM estimates WHERE group_id=$1', [g.id]);
      const summary = { low: res.low, likely: res.likely, high: res.high, people: e.travelers.length, gaps: res.gaps.length };
      await t.q('INSERT INTO estimates(id,group_id,version,data,summary,created_by) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6)', [uid(), g.id, v.v, J(e), J(summary), me]);
      await t.q('DELETE FROM budget_lines WHERE group_id=$1', [g.id]);
      const acc = new Map<string, number>();
      for (const l of res.byCategory) { const k = (on(l.category) ?? on('outros') ?? cats.find((x) => x.active))!; acc.set(k.id, (acc.get(k.id) ?? 0) + l.likely); }
      for (const [k, cents] of acc) if (cents) await t.q('INSERT INTO budget_lines VALUES ($1,$2,$3)', [g.id, k, cents]);
      await audit(t, g.id, me, 'orcamento_da_simulacao', 'orcamento', g.id, null, { versao: v.v, ...summary });
      return { version: v.v, ...summary };
    });
    return ok(c, r);
  });
  api.get('/groups/:gid/assistant', async (c) => {
    const gid = c.req.param('gid'), me = c.get('user').id, m = await member(db, gid, me);
    if (!m.active) throw forbidden();
    const msgs = await db.q('SELECT id::int AS id, role, content, meta, created_at AS "createdAt" FROM assistant_messages WHERE group_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 30', [gid, me]);
    return c.json({ available: !!o.assistant?.apiKey, provider: 'Claude', messages: msgs.reverse() });
  });
  api.post('/groups/:gid/assistant', async (c) => {
    const gid = c.req.param('gid'), u = c.get('user'), m = await member(db, gid, u.id), b = await body(c);
    if (!m.active) throw forbidden();
    const [g] = await db.q('SELECT * FROM groups WHERE id=$1', [gid]);
    feature(g, 'assistente');
    if (!o.assistant?.apiKey) throw new ApiError(503, 'ia_indisponivel', 'O assistente não está ativado neste servidor. O simulador manual funciona normalmente.');
    const text = str(b.text, 'a mensagem', 2000);
    await limit(db, `ia:${u.id}`, o.assistant.perUserDay ?? 20, DAY, 'Você chegou ao limite de mensagens de hoje para o assistente.');
    await limit(db, 'ia:geral', o.assistant.perDay ?? 200, DAY, 'O assistente chegou ao limite de uso de hoje. O simulador manual continua funcionando.');
    const history = (await db.q('SELECT role, content FROM assistant_messages WHERE group_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 8', [gid, u.id])).reverse();
    const [members, cats, plans, budget, subs, shop] = await Promise.all([
      db.q('SELECT u.id, u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.group_id=$1 AND m.active ORDER BY m.pos', [gid]),
      db.q('SELECT slug, name, active FROM categories WHERE group_id=$1 ORDER BY pos', [gid]),
      db.q('SELECT id, kind, name, data FROM plans WHERE group_id=$1', [gid]),
      db.q('SELECT c.slug, b.cents FROM budget_lines b JOIN categories c ON c.id=b.category_id WHERE b.group_id=$1', [gid]),
      db.q('SELECT name, member_ids FROM subgroups WHERE group_id=$1', [gid]),
      db.q('SELECT name, qty, est_cents FROM shopping_items WHERE group_id=$1 AND expense_id IS NULL', [gid]),
    ]);
    const r = await runAssistant(o.assistant, { group: g, members, categories: cats, plans, budget, subgroups: subs, shopping: shop, current: b.estimate ? cleanEstimate(b.estimate) : null, history, text });
    await db.tx(async (t) => {
      await t.q(`INSERT INTO assistant_messages(group_id,user_id,role,content) VALUES ($1,$2,'user',$3)`, [gid, u.id, redact(text)]);
      await t.q(`INSERT INTO assistant_messages(group_id,user_id,role,content,meta) VALUES ($1,$2,'assistant',$3,$4::jsonb)`, [gid, u.id, r.text, J({ sources: r.sources, estimate: r.estimate, searchError: r.searchError })]);
    });
    return c.json(r);
  });

  // ---------- encerramento ----------
  api.post('/groups/:gid/status', async (c) => {
    const b = await body(c);
    await mutate(c, 'admin', async ({ t, g, me, push, name }) => {
      if (!['ativo', 'encerrando', 'quitado'].includes(b.status)) throw bad('Situação inválida.');
      if (b.status === g.status) return;
      if (b.status === 'quitado') {
        const s = await openItems(t, g.id);
        if (s.debts.length || s.payments || s.proposals) throw conflict('pendencias', 'Ainda há pendências. O grupo só fica quitado com tudo resolvido.', { debts: s.debts.length, payments: s.payments, proposals: s.proposals });
      }
      await t.q('UPDATE groups SET status=$2 WHERE id=$1', [g.id, b.status]);
      await audit(t, g.id, me, 'grupo_situacao', 'grupo', g.id, { status: g.status }, { status: b.status });
      const title = { ativo: 'foi reaberto', encerrando: 'está em acerto final', quitado: 'está quitado' }[b.status as 'ativo'];
      await notify(t, push, (await activeIds(t, g.id)).filter((x) => x !== me), g.id, { type: 'grupo', title: `${g.name} ${title}`, body: `Mudança feita por ${name}.`, link: `/g/${g.id}/acertos`, dedupe: `sit:${g.id}:${g.rev}` });
    }, { closedOk: true });
    return ok(c);
  });
  api.get('/groups/:gid/relatorio.pdf', async (c) => {
    const gid = c.req.param('gid'), m = await member(db, gid, c.get('user').id);
    if (!m.active) throw forbidden();
    const { pdf, name } = await buildReport(db, gid);
    c.header('Content-Type', 'application/pdf');
    c.header('Content-Disposition', `attachment; filename="${name}"`);
    return c.body(new Uint8Array(pdf) as any);
  });

  // ---------- avisos ----------
  api.get('/notifications', async (c) => { await reminders(c.get('user').id); return c.json(await db.q(`SELECT n.id::int AS id, n.type, n.title, n.body, n.link, n.read_at AS "readAt", n.created_at AS "createdAt", g.name AS "groupName" FROM notifications n LEFT JOIN groups g ON g.id=n.group_id WHERE n.user_id=$1 AND ($2::text IS NULL OR n.group_id=$2) ORDER BY n.id DESC LIMIT 80`, [c.get('user').id, c.get('lim')])); });
  api.post('/notifications/read', async (c) => {
    const b = await body(c);
    if (b.id) await db.q('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND id=$2 AND read_at IS NULL', [c.get('user').id, int(b.id, 'aviso', 1, 2 ** 31)]);
    else await db.q('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [c.get('user').id]);
    return ok(c);
  });
  api.post('/push', async (c) => {
    if (!o.push) throw new ApiError(503, 'push', 'Avisos no aparelho não estão ativados neste servidor.');
    const b = await body(c); let u: URL;
    try { u = new URL(b.endpoint); } catch { throw bad('Inscrição inválida.'); }
    if (u.protocol !== 'https:' || !PUSH_HOSTS.test(u.hostname)) throw bad('Serviço de avisos não reconhecido.');
    await db.q('INSERT INTO push_subs(endpoint,user_id,p256dh,auth) VALUES ($1,$2,$3,$4) ON CONFLICT (endpoint) DO UPDATE SET user_id=$2,p256dh=$3,auth=$4', [u.href, c.get('user').id, str(b.keys?.p256dh, 'a chave', 200), str(b.keys?.auth, 'a chave', 100)]);
    return ok(c);
  });
  api.post('/push/remove', async (c) => { const b = await body(c); await db.q('DELETE FROM push_subs WHERE endpoint=$1 AND user_id=$2', [String(b.endpoint), c.get('user').id]); return ok(c); });

  /** Lembrete semanal de dívida aberta há mais de 3 dias. A chave por semana impede repetição. */
  async function reminders(onlyUser?: string) {
    const rows = await db.q(`SELECT l.group_id, g.name, l.debtor, l.creditor, uc.name AS cname, sum(l.cents)::int - (SELECT coalesce(sum(p.cents),0) FROM payments p WHERE p.group_id=l.group_id AND p.debtor=l.debtor AND p.creditor=l.creditor AND p.status='aguardando')::int AS free
      FROM ledger l JOIN groups g ON g.id=l.group_id AND g.deleted_at IS NULL JOIN users ud ON ud.id=l.debtor JOIN users uc ON uc.id=l.creditor
      WHERE ud.reminders AND ($1::text IS NULL OR l.debtor=$1) GROUP BY l.group_id,g.name,l.debtor,l.creditor,uc.name
      HAVING sum(l.cents)>0 AND min(l.created_at) < now() - interval '3 days' LIMIT 2000`, [onlyUser ?? null]);
    const week = Math.floor((Date.now() / 86400000 + 3) / 7), push: PushJob[] = [];
    for (const r of rows) if (r.free > 0) await notify(db, push, [r.debtor], r.group_id, { type: 'lembrete', title: `Falta acertar com ${r.cname}`, body: `${brl(r.free)} em ${r.name}.`, link: `/g/${r.group_id}/acertos`, dedupe: `lem:${r.group_id}:${r.creditor}:${week}`, pair: `${pairKey(r.group_id, r.debtor, r.creditor)}>${r.creditor}` });
    await flush(push);
    return rows.length;
  }

  api.all('*', () => { throw notFound(); });
  app.route('/api', api);
  return { app, reminders };
}
export { br };
