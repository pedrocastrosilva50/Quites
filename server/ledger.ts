/** Regras financeiras. Tudo roda dentro de uma transação com a linha do grupo travada. */
import { brl } from '../shared/money.ts';
import type { Q, Row } from './db.ts';
import { ApiError, audit, bad, conflict, forbidden, notFound, notify, pairKey, uid, type PushJob } from './core.ts';

export interface Pair { ab: number; ba: number; pendAB: number; pendBA: number; freeAB: number; freeBA: number }

/** ab = quanto A deve a B. free = o que não está preso em um pagamento aguardando confirmação. */
export async function pairState(t: Q, g: string, a: string, b: string): Promise<Pair> {
  const sum = async (d: string, c: string) => Number((await t.q('SELECT coalesce(sum(cents),0)::int AS s FROM ledger WHERE group_id=$1 AND debtor=$2 AND creditor=$3', [g, d, c]))[0].s);
  const pend = async (d: string, c: string) => Number((await t.q(`SELECT coalesce(sum(cents),0)::int AS s FROM payments WHERE group_id=$1 AND debtor=$2 AND creditor=$3 AND status='aguardando'`, [g, d, c]))[0].s);
  const ab = await sum(a, b), ba = await sum(b, a), pendAB = await pend(a, b), pendBA = await pend(b, a);
  return { ab, ba, pendAB, pendBA, freeAB: Math.max(0, ab - pendAB), freeBA: Math.max(0, ba - pendBA) };
}
const post = (t: Q, r: { g: string; d: string; c: string; cents: number; kind: string; expense?: string; ref?: string; note?: string; actor: string }) =>
  t.q('INSERT INTO ledger(group_id,debtor,creditor,cents,kind,expense_id,ref_id,note,actor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [r.g, r.d, r.c, r.cents, r.kind, r.expense ?? null, r.ref ?? null, r.note ?? '', r.actor]);

/**
 * Depois de qualquer mudança entre duas pessoas:
 * 1. se alguém ficou com saldo negativo (pagou ou abateu mais do que devia após uma edição),
 *    o excedente vira uma obrigação de devolução no sentido contrário, sem mexer no acerto antigo;
 * 2. uma proposta aberta baseada em valores antigos é invalidada;
 * 3. lembretes de dívidas quitadas somem.
 */
export async function afterChange(t: Q, push: PushJob[], g: string, a: string, b: string, actor: string, why: string, ref?: string) {
  let p = await pairState(t, g, a, b);
  for (const [d, c, v] of [[a, b, p.ab], [b, a, p.ba]] as const) {
    if (v < 0) {
      await post(t, { g, d, c, cents: -v, kind: 'devolucao', ref, note: `Excedente de ${brl(-v)} após ${why}`, actor });
      await post(t, { g, d: c, c: d, cents: -v, kind: 'devolucao', ref, note: `Devolver ${brl(-v)} acertados a mais, após ${why}`, actor });
      await audit(t, g, actor, 'ajuste_devolucao', 'divida', pairKey(g, a, b), { deve: d, para: c, cents: v }, { deve: c, para: d, cents: -v });
    }
  }
  p = await pairState(t, g, a, b);
  const open = await t.q(`SELECT * FROM proposals WHERE group_id=$1 AND status='aberta' AND ((a=$2 AND b=$3) OR (a=$3 AND b=$2))`, [g, a, b]);
  for (const o of open) {
    const [x, y] = o.a === a ? [p.freeAB, p.freeBA] : [p.freeBA, p.freeAB];
    if (x !== o.owed_ab || y !== o.owed_ba) {
      const reason = `Os valores mudaram após ${why}.`;
      await t.q(`UPDATE proposals SET status='invalidada', reason=$2, resolved_at=now() WHERE id=$1`, [o.id, reason]);
      await audit(t, g, actor, 'proposta_invalidada', 'proposta', o.id, { status: 'aberta', ...o }, { status: 'invalidada', reason });
      await notify(t, push, [a, b], g, { type: 'proposta', title: 'Proposta de abatimento invalidada', body: `${reason} É preciso propor de novo.`, link: `/g/${g}/acertos`, dedupe: `prop-inv:${o.id}`, pair: pairKey(g, a, b) });
    }
  }
  for (const [d, c, v] of [[a, b, p.freeAB], [b, a, p.freeBA]] as const) {
    if (v === 0) await t.q(`DELETE FROM notifications WHERE user_id=$1 AND group_id=$2 AND pair=$3 AND type IN ('cobranca','lembrete')`, [d, g, `${pairKey(g, a, b)}>${c}`]);
  }
}

/** Obrigações que uma despesa gera. Num reembolso, quem recebeu o dinheiro deve a cada participante. */
export function expenseObligations(kind: string, payer: string, shares: { userId: string; cents: number }[]) {
  const m = new Map<string, number>();
  for (const s of shares) if (s.userId !== payer) m.set(kind === 'reembolso' ? `${payer}>${s.userId}` : `${s.userId}>${payer}`, s.cents);
  return m;
}

/** Lança no livro só a diferença entre o que a despesa já gerou e o que passa a gerar. */
export async function postExpense(t: Q, push: PushJob[], e: Row, want: Map<string, number>, kind: 'cota' | 'reembolso' | 'ajuste' | 'cancelamento', actor: string) {
  const rows = await t.q(`SELECT debtor, creditor, sum(cents)::int AS s FROM ledger WHERE expense_id=$1 GROUP BY 1,2`, [e.id]);
  const have = new Map(rows.map((r) => [`${r.debtor}>${r.creditor}`, Number(r.s)]));
  const pairs = new Set<string>();
  for (const k of new Set([...have.keys(), ...want.keys()])) {
    const delta = (want.get(k) ?? 0) - (have.get(k) ?? 0);
    if (!delta) continue;
    const [d, c] = k.split('>');
    const note = kind === 'ajuste' ? `Edição de "${e.description}"` : kind === 'cancelamento' ? `Cancelamento de "${e.description}"` : e.description;
    await post(t, { g: e.group_id, d, c, cents: delta, kind, expense: e.id, ref: `${e.id}:v${e.version}`, note, actor });
    pairs.add([d, c].sort().join('>'));
  }
  const why = kind === 'cota' || kind === 'reembolso' ? 'uma nova despesa' : kind === 'cancelamento' ? 'o cancelamento de uma despesa' : 'a edição de uma despesa';
  for (const p of pairs) { const [a, b] = p.split('>'); await afterChange(t, push, e.group_id, a, b, actor, why, e.id); }
}

// ---------- pagamentos ----------
export async function createPayment(t: Q, push: PushJob[], g: string, me: string, meName: string, i: { creditor: string; cents: number; proofId: string; note: string; clientId: string }) {
  const [dup] = await t.q('SELECT id FROM payments WHERE group_id=$1 AND debtor=$2 AND client_id=$3', [g, me, i.clientId]);
  if (dup) return dup.id as string;
  const p = await pairState(t, g, me, i.creditor);
  if (i.cents > p.freeAB) throw conflict('valor_maior', p.freeAB ? `O valor em aberto é ${brl(p.freeAB)}.` : 'Não há valor em aberto para pagar a essa pessoa.', { free: p.freeAB });
  const id = uid();
  await t.q(`INSERT INTO payments(id,group_id,client_id,debtor,creditor,cents,status,proof_id,note) VALUES ($1,$2,$3,$4,$5,$6,'aguardando',$7,$8)`,
    [id, g, i.clientId, me, i.creditor, i.cents, i.proofId, i.note]);
  await audit(t, g, me, 'pagamento_enviado', 'pagamento', id, null, { para: i.creditor, cents: i.cents });
  await afterChange(t, push, g, me, i.creditor, me, 'o envio de um pagamento', id);
  await notify(t, push, [i.creditor], g, { type: 'pagamento', title: `${meName} enviou um comprovante`, body: `${brl(i.cents)} aguardando sua confirmação.`, link: `/g/${g}/acertos`, dedupe: `pag:${id}`, pair: pairKey(g, me, i.creditor) });
  return id;
}

export async function resolvePayment(t: Q, push: PushJob[], g: string, id: string, me: string, action: 'confirmar' | 'recusar' | 'cancelar', reason = '') {
  const [p] = await t.q('SELECT * FROM payments WHERE id=$1 AND group_id=$2 FOR UPDATE', [id, g]);
  if (!p) throw notFound('Pagamento não encontrado.');
  if (action === 'cancelar' ? p.debtor !== me : p.creditor !== me) throw forbidden(action === 'cancelar' ? 'Só quem enviou pode cancelar.' : 'Só quem vai receber pode confirmar ou recusar.');
  const next = { confirmar: 'confirmado', recusar: 'recusado', cancelar: 'cancelado' }[action];
  if (p.status === next) return; // clique repetido
  if (p.status !== 'aguardando') throw conflict('ja_resolvido', 'Este pagamento já foi resolvido.');
  if (action === 'recusar' && !reason) throw bad('Diga o motivo da recusa.');
  await t.q('UPDATE payments SET status=$2, reason=$3, resolved_at=now() WHERE id=$1', [id, next, reason]);
  if (action === 'confirmar') await post(t, { g, d: p.debtor, c: p.creditor, cents: -p.cents, kind: 'pagamento', ref: id, note: 'Pagamento confirmado', actor: me });
  await audit(t, g, me, `pagamento_${next}`, 'pagamento', id, { status: 'aguardando' }, { status: next, cents: p.cents }); // o motivo fica só com as duas partes
  await afterChange(t, push, g, p.debtor, p.creditor, me, action === 'confirmar' ? 'a confirmação de um pagamento' : 'a mudança em um pagamento', id);
  if (action !== 'cancelar') await notify(t, push, [p.debtor], g, {
    type: 'pagamento', title: action === 'confirmar' ? 'Pagamento confirmado' : 'Pagamento recusado',
    body: action === 'confirmar' ? `${brl(p.cents)} recebidos.` : `${brl(p.cents)}: ${reason}`, link: `/g/${g}/acertos`, dedupe: `pag-${next}:${id}`, pair: pairKey(g, p.debtor, p.creditor) });
}

// ---------- abatimento com consentimento ----------
export async function propose(t: Q, push: PushJob[], g: string, me: string, meName: string, other: string, expect: { iOwe: number; theyOwe: number }) {
  if (me === other) throw bad('Escolha outra pessoa.');
  const [open] = await t.q(`SELECT * FROM proposals WHERE group_id=$1 AND status='aberta' AND ((a=$2 AND b=$3) OR (a=$3 AND b=$2))`, [g, me, other]);
  if (open) { if (open.a === me) return open.id as string; throw conflict('ja_proposta', 'Já existe uma proposta aberta entre vocês. Responda a ela.'); }
  const p = await pairState(t, g, me, other);
  const cents = Math.min(p.freeAB, p.freeBA);
  if (cents <= 0) throw conflict('sem_oposto', 'Só dá para abater quando há valores em aberto dos dois lados. Pagamentos aguardando confirmação não entram.');
  if (expect.iOwe !== p.freeAB || expect.theyOwe !== p.freeBA) throw conflict('mudou', 'Os valores mudaram. Confira a proposta de novo.', { iOwe: p.freeAB, theyOwe: p.freeBA });
  const id = uid();
  await t.q(`INSERT INTO proposals(id,group_id,a,b,owed_ab,owed_ba,cents,status,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,'aberta',$3)`, [id, g, me, other, p.freeAB, p.freeBA, cents]);
  await t.q('INSERT INTO proposal_approvals(proposal_id,user_id) VALUES ($1,$2)', [id, me]);
  await audit(t, g, me, 'proposta_criada', 'proposta', id, null, { a: me, b: other, aDeve: p.freeAB, bDeve: p.freeBA, abater: cents });
  await notify(t, push, [other], g, { type: 'proposta', title: `${meName} propôs um abatimento`, body: `Abater ${brl(cents)} de cada lado. Precisa da sua aprovação.`, link: `/g/${g}/acertos`, dedupe: `prop:${id}`, pair: pairKey(g, me, other) });
  return id;
}

export async function answerProposal(t: Q, push: PushJob[], g: string, id: string, me: string, action: 'aprovar' | 'recusar' | 'cancelar') {
  const [p] = await t.q('SELECT * FROM proposals WHERE id=$1 AND group_id=$2 FOR UPDATE', [id, g]);
  if (!p) throw notFound('Proposta não encontrada.');
  if (me !== p.a && me !== p.b) throw forbidden('Só as duas pessoas da proposta podem responder.');
  if (action === 'cancelar' && me !== p.a) throw forbidden('Só quem propôs pode cancelar.');
  if (action !== 'cancelar' && me === p.a) throw new ApiError(403, 'sem_permissao', 'Você já aprovou ao propor. Falta a outra pessoa responder.');
  const next = { aprovar: 'aplicada', recusar: 'recusada', cancelar: 'cancelada' }[action];
  if (p.status === next) return; // clique repetido: nada acontece de novo
  if (p.status !== 'aberta') throw conflict('ja_resolvida', p.status === 'invalidada' ? 'Os valores mudaram e a proposta perdeu a validade. Proponha de novo.' : 'Esta proposta já foi resolvida.');
  if (action === 'aprovar') {
    const s = await pairState(t, g, p.a, p.b);
    if (s.freeAB !== p.owed_ab || s.freeBA !== p.owed_ba) { await afterChange(t, push, g, p.a, p.b, me, 'uma mudança nos valores', id); return 'invalidada'; }
    await t.q('INSERT INTO proposal_approvals(proposal_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, me]);
    await t.q(`UPDATE proposals SET status='aplicada', resolved_at=now() WHERE id=$1`, [id]);
    await post(t, { g, d: p.a, c: p.b, cents: -p.cents, kind: 'abatimento', ref: id, note: 'Abatimento aprovado pelos dois', actor: me });
    await post(t, { g, d: p.b, c: p.a, cents: -p.cents, kind: 'abatimento', ref: id, note: 'Abatimento aprovado pelos dois', actor: me });
  } else await t.q('UPDATE proposals SET status=$2, resolved_at=now() WHERE id=$1', [id, next]);
  await audit(t, g, me, `proposta_${next}`, 'proposta', id, { status: 'aberta' }, { status: next, cents: p.cents });
  if (action === 'aprovar') await afterChange(t, push, g, p.a, p.b, me, 'um abatimento', id);
  await notify(t, push, [me === p.a ? p.b : p.a], g, { type: 'proposta', title: { aprovar: 'Abatimento aprovado', recusar: 'Abatimento recusado', cancelar: 'Proposta cancelada' }[action],
    body: action === 'aprovar' ? `${brl(p.cents)} abatidos de cada lado.` : 'As dívidas continuam como estavam.', link: `/g/${g}/acertos`, dedupe: `prop-${next}:${id}`, pair: pairKey(g, p.a, p.b) });
}

export async function openItems(t: Q, g: string) {
  const debts = (await t.q(`SELECT debtor, creditor, sum(cents)::int AS cents FROM ledger WHERE group_id=$1 GROUP BY 1,2 HAVING sum(cents) <> 0`, [g])).map((r) => ({ debtor: r.debtor, creditor: r.creditor, cents: Number(r.cents) }));
  const [p] = await t.q(`SELECT (SELECT count(*) FROM payments WHERE group_id=$1 AND status='aguardando')::int AS pay, (SELECT count(*) FROM proposals WHERE group_id=$1 AND status='aberta')::int AS prop`, [g]);
  return { debts, payments: p.pay as number, proposals: p.prop as number };
}
