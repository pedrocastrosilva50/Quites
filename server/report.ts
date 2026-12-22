import PDFDocument from 'pdfkit';
import { brl, ROUNDING_RULE } from '../shared/money.ts';
import { MODE_LABEL } from '../shared/split.ts';
import { br, brTime } from '../shared/dates.ts';
import type { DB, Row } from './db.ts';

const INK = '#000000', MUTE = '#55605A', LINE = '#D5DBD7', GREEN = '#00704A';
const STATUS: Record<string, string> = { ativo: 'Em andamento', encerrando: 'Em acerto final', quitado: 'Quitado' };

/** Relatório do grupo. Comprovantes, chaves Pix e observações de pagamento ficam de fora. */
export async function buildReport(db: DB, gid: string): Promise<{ pdf: Buffer; name: string }> {
  const [g] = await db.q('SELECT * FROM groups WHERE id=$1', [gid]);
  const members = await db.q('SELECT u.id, u.name, m.active FROM members m JOIN users u ON u.id=m.user_id WHERE m.group_id=$1 ORDER BY m.pos', [gid]);
  const nm = new Map(members.map((m) => [m.id, m.name as string]));
  const exp = await db.q('SELECT e.*, c.name AS cat FROM expenses e JOIN categories c ON c.id=e.category_id WHERE e.group_id=$1 ORDER BY e.date, e.created_at', [gid]);
  const sh = await db.q('SELECT s.* FROM expense_shares s JOIN expenses e ON e.id=s.expense_id JOIN members m ON m.group_id=e.group_id AND m.user_id=s.user_id WHERE e.group_id=$1 ORDER BY m.pos', [gid]);
  const pays = await db.q(`SELECT * FROM payments WHERE group_id=$1 AND status IN ('confirmado','aguardando') ORDER BY created_at`, [gid]);
  const offs = await db.q(`SELECT * FROM proposals WHERE group_id=$1 AND status='aplicada' ORDER BY resolved_at`, [gid]);
  const debts = await db.q('SELECT debtor, creditor, sum(cents)::int AS cents FROM ledger WHERE group_id=$1 GROUP BY 1,2 HAVING sum(cents)<>0', [gid]);

  const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 56, left: 48, right: 48 }, bufferPages: true, info: { Title: `Relatório: ${g.name}`, Author: 'Quites' } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const end = new Promise<Buffer>((r) => doc.on('end', () => r(Buffer.concat(chunks))));
  const L = 48, W = doc.page.width - 96, clean = (t: string) => t.replace(/[^\u0020-\u00ff]/g, '').trim() || ' ';
  const room = (h: number) => { if (doc.y + h > doc.page.height - 60) doc.addPage(); };
  const h2 = (t: string) => { room(70); doc.moveDown(1.2).font('Helvetica-Bold').fontSize(13).fillColor(INK).text(t, L); doc.moveDown(0.4); };
  const row = (cells: [string, number, ('left' | 'right')?][], o: { bold?: boolean; size?: number; color?: string; line?: boolean } = {}) => {
    const size = o.size ?? 10; doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    const h = Math.max(...cells.map(([t, w]) => doc.heightOfString(clean(t), { width: W * w - 8 })));
    room(h + 8); const y = doc.y; let x = L;
    for (const [t, w, al] of cells) { doc.fillColor(o.color ?? INK).text(clean(t), x, y, { width: W * w - 8, align: al ?? 'left' }); x += W * w; }
    doc.y = y + h + 4;
    if (o.line !== false) { doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(0.5).strokeColor(LINE).stroke(); doc.y += 5; }
  };
  const note = (t: string) => { room(20); doc.font('Helvetica').fontSize(9.5).fillColor(MUTE).text(clean(t), L, doc.y, { width: W }); };

  // marca: anel com o sinal de igual e a cauda do Q
  doc.lineWidth(3.6).strokeColor(INK).circle(L + 14, 62, 11.2).stroke();
  doc.lineWidth(2.7).strokeColor(GREEN).moveTo(L + 8.6, 59.1).lineTo(L + 19.4, 59.1).moveTo(L + 8.6, 63.6).lineTo(L + 16.2, 63.6).stroke();
  doc.lineWidth(3.6).strokeColor(INK).moveTo(L + 18, 66).lineTo(L + 26, 74).stroke();
  doc.font('Helvetica-Bold').fontSize(16).fillColor(INK).text('Quites', L + 34, 53);
  doc.font('Helvetica').fontSize(9.5).fillColor(MUTE).text(`Gerado em ${brTime(new Date().toISOString())}`, L, 56, { width: W, align: 'right' });
  doc.y = 100; doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text(clean(g.name), L, doc.y, { width: W });
  note(`${STATUS[g.status]}. ${g.start_date ? `De ${br(g.start_date)}${g.end_date ? ` a ${br(g.end_date)}` : ''}. ` : ''}${members.length} ${members.length === 1 ? 'pessoa' : 'pessoas'}: ${members.map((m) => m.name + (m.active ? '' : ' (saiu)')).join(', ')}.`);

  const live = exp.filter((e) => e.status === 'ativa'), sum = (k: string) => live.filter((e) => e.kind === k).reduce((a, e) => a + e.cents, 0);
  const total = sum('despesa'), refunds = sum('reembolso');
  h2('Resumo');
  row([['Total de despesas', 0.7], [brl(total), 0.3, 'right']]);
  if (refunds) { row([['Reembolsos recebidos', 0.7], ['- ' + brl(refunds), 0.3, 'right']]); row([['Total depois dos reembolsos', 0.7], [brl(total - refunds), 0.3, 'right']]); }
  row([['Pagamentos confirmados entre pessoas', 0.7], [brl(pays.filter((p) => p.status === 'confirmado').reduce((a, p) => a + p.cents, 0)), 0.3, 'right']]);
  row([['Abatimentos aprovados (de cada lado)', 0.7], [brl(offs.reduce((a, p) => a + p.cents, 0)), 0.3, 'right']]);
  note('Pagamentos e abatimentos acertam dívidas. Eles não mudam o total gasto.');

  h2('Cota de cada pessoa');
  row([['Pessoa', 0.4], ['Pagou por todos', 0.3, 'right'], ['Sua cota', 0.3, 'right']], { bold: true, color: MUTE, size: 9.5 });
  const val = (e: Row, c: number) => (e.kind === 'reembolso' ? -c : c), liveIds = new Map(live.map((e) => [e.id, e]));
  for (const m of members) {
    const paid = live.filter((e) => e.payer_id === m.id).reduce((a, e) => a + val(e, e.cents), 0);
    const own = sh.filter((s) => s.user_id === m.id && liveIds.has(s.expense_id)).reduce((a, s) => a + val(liveIds.get(s.expense_id)!, s.cents), 0);
    row([[m.name, 0.4], [brl(paid), 0.3, 'right'], [brl(own), 0.3, 'right']]);
  }

  h2('Despesas');
  if (!live.length) note('Nenhuma despesa registrada.');
  const line = (e: Row) => {
    room(52);
    const off = e.status === 'cancelada';
    row([[br(e.date), 0.14], [`${e.description}${off ? ' (cancelada)' : ''}${e.kind === 'reembolso' ? ' (reembolso)' : ''}`, 0.6], [brl(e.cents), 0.26, 'right']], { bold: true, line: false, color: off ? MUTE : INK });
    row([['', 0.14], [`${e.cat}. ${e.kind === 'reembolso' ? 'Recebido por' : 'Pago por'} ${nm.get(e.payer_id)}. ${MODE_LABEL[e.split.mode as 'igual']}: ${sh.filter((s) => s.expense_id === e.id).map((s) => `${nm.get(s.user_id)} ${brl(s.cents)}`).join('; ')}.`, 0.86]], { size: 9.5, color: MUTE });
  };
  live.forEach(line);
  if (live.length) note(ROUNDING_RULE);
  const dead = exp.filter((e) => e.status !== 'ativa');
  if (dead.length) { h2('Canceladas'); note('Ficam registradas, mas não entram em nenhuma conta deste relatório.'); doc.moveDown(0.4); dead.forEach(line); }

  h2('Pagamentos');
  if (!pays.length) note('Nenhum pagamento registrado.');
  for (const p of pays) row([[br(new Date(p.created_at).toISOString()), 0.14], [`${nm.get(p.debtor)} pagou a ${nm.get(p.creditor)}${p.status === 'aguardando' ? ' (aguardando confirmação)' : ''}`, 0.6], [brl(p.cents), 0.26, 'right']]);
  h2('Abatimentos');
  if (!offs.length) note('Nenhum abatimento aplicado.');
  for (const p of offs) row([[br(new Date(p.resolved_at).toISOString()), 0.14], [`${nm.get(p.a)} e ${nm.get(p.b)}, aprovado pelos dois`, 0.6], [brl(p.cents), 0.26, 'right']]);

  h2('Saldo final');
  if (!debts.length) row([['Todas as contas estão quites.', 1]], { bold: true, color: GREEN });
  for (const d of debts) row([[`${nm.get(d.debtor)} deve a ${nm.get(d.creditor)}`, 0.74], [brl(d.cents), 0.26, 'right']], { bold: true });

  const r = doc.bufferedPageRange();
  for (let i = 0; i < r.count; i++) {
    doc.switchToPage(i); doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(9).fillColor(MUTE).text(`Página ${i + 1} de ${r.count}`, L, doc.page.height - 38, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
  const slug = (g.name as string).normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'grupo';
  return { pdf: await end, name: `quites-${slug}.pdf` };
}
