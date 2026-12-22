/** Dados fictícios para avaliação. Tudo fica marcado com is_demo e pode ser apagado sem tocar no resto. */
import { computeSplit } from '../shared/split.ts';
import { CATEGORIES } from '../shared/catalog.ts';
import { expenseObligations, postExpense } from './ledger.ts';
import { audit, cleanCode, J, makeCrypto, newCode, uid } from './core.ts';
import type { DB } from './db.ts';

export async function createDemo(db: DB, secret: string) {
  if ((await db.q('SELECT 1 FROM users WHERE is_demo LIMIT 1')).length) throw new Error('A demonstração já existe. Rode a limpeza antes de criar de novo.');
  const cr = makeCrypto(secret), people: { id: string; name: string; code: string }[] = [];
  await db.tx(async (t) => {
    for (const name of ['Augusto', 'Pedro', 'Marina', 'Lia']) {
      const p = { id: uid(), name, code: newCode() }; people.push(p);
      await t.q('INSERT INTO users(id,name,code_hash,code_at,is_demo) VALUES ($1,$2,$3,now(),true)', [p.id, name, cr.mac('codigo', cleanCode(p.code))]);
    }
    const [a, p, m, l] = people.map((x) => x.id), g = uid(), order = [a, p, m, l];
    await t.q('UPDATE users SET pix_enc=$2 WHERE id=$1', [a, cr.enc(JSON.stringify({ type: 'aleatoria', key: '123e4567-e12b-12d1-a456-426655440000', name: 'Augusto Exemplo', city: 'Osasco' }))]);
    await t.q(`INSERT INTO groups(id,name,type,start_date,end_date,features,created_by,is_demo) VALUES ($1,'Angra (demonstração)','viagem','2027-12-10','2027-12-14',$2::jsonb,$3,true)`, [g, J(['orcamento', 'lista', 'checklist', 'carros', 'estadias', 'assistente']), a]);
    for (const [i, u] of order.entries()) await t.q('INSERT INTO members(group_id,user_id,role,pos) VALUES ($1,$2,$3,$4)', [g, u, i ? 'membro' : 'admin', i]);
    const cat: Record<string, string> = {};
    for (const [i, s] of ['hospedagem', 'combustivel', 'pedagios', 'mercado', 'bebidas', 'passeios', 'outros'].entries()) { cat[s] = uid(); await t.q('INSERT INTO categories(id,group_id,slug,name,pos,active) VALUES ($1,$2,$3,$4,$5,$6)', [cat[s], g, s, CATEGORIES[s], i, s !== 'passeios']); }
    const add = async (payer: string, by: string, d: string, cents: number, c: string, date: string, ids: string[]) => {
      const id = uid(), split = { mode: 'igual' as const, ids }, r = computeSplit(cents, split, order);
      if (!r.ok) throw new Error(r.error);
      await t.q(`INSERT INTO expenses(id,group_id,client_id,payer_id,created_by,description,cents,date,category_id,split) VALUES ($1,$2,$1,$3,$4,$5,$6,$7,$8,$9::jsonb)`, [id, g, payer, by, d, cents, date, cat[c], J(split)]);
      for (const s of r.shares) await t.q('INSERT INTO expense_shares VALUES ($1,$2,$3)', [id, s.userId, s.cents]);
      await postExpense(t, [], { id, group_id: g, version: 1, description: d }, expenseObligations('despesa', payer, r.shares), 'cota', by);
      await audit(t, g, by, 'despesa_criada', 'despesa', id, null, { descricao: d, cents });
    };
    await add(a, a, 'Sinal da casa', 80000, 'hospedagem', '2026-12-05', order);
    await add(p, p, 'Mercado da semana', 41270, 'mercado', '2026-12-12', order);
    await add(m, m, 'Bebidas do primeiro dia', 18000, 'bebidas', '2026-12-14', [p, m, l]);
    await t.q('INSERT INTO budget_lines VALUES ($1,$2,$3),($1,$4,$5),($1,$6,$7)', [g, cat.hospedagem, 160000, cat.mercado, 70000, cat.bebidas, 25000]);
    await t.q(`INSERT INTO shopping_items(id,group_id,name,qty,category_id,est_cents,created_by) VALUES ($1,$2,'Carvão','3 sacos',$3,7500,$4),($5,$2,'Gelo','4 pacotes',$3,4800,$4)`, [uid(), g, cat.mercado, a, uid()]);
    await t.q(`INSERT INTO checklist_items(id,group_id,text) VALUES ($1,$2,'Protetor solar'),($3,$2,'Caixa de som')`, [uid(), g, uid()]);
  });
  return people;
}

export async function clearDemo(db: DB) {
  return db.tx(async (t) => {
    // Um grupo só entra na limpeza se foi criado na demonstração E ninguém real entrou nele.
    const [mix] = await t.q('SELECT count(*)::int AS n FROM members m JOIN groups g ON g.id=m.group_id JOIN users u ON u.id=m.user_id WHERE g.is_demo<>u.is_demo');
    if (mix.n) throw new Error('Há pessoas reais em grupos de demonstração (ou o contrário). Nada foi apagado.');
    await t.q(`SELECT set_config('quites.limpeza_demo','sim',true)`);
    const G = 'IN (SELECT id FROM groups WHERE is_demo)', U = 'IN (SELECT id FROM users WHERE is_demo)';
    for (const x of ['assistant_messages', 'notifications', 'audit', 'estimates', 'conversions', 'plans', 'checklist_items', 'shopping_items', 'budget_lines']) await t.q(`DELETE FROM ${x} WHERE group_id ${G}`);
    await t.q(`DELETE FROM proposal_approvals WHERE proposal_id IN (SELECT id FROM proposals WHERE group_id ${G})`);
    for (const x of ['proposals', 'payments', 'ledger']) await t.q(`DELETE FROM ${x} WHERE group_id ${G}`);
    await t.q(`DELETE FROM expense_shares WHERE expense_id IN (SELECT id FROM expenses WHERE group_id ${G})`);
    for (const x of ['expenses', 'attachments', 'subgroups', 'categories', 'invites', 'members']) await t.q(`DELETE FROM ${x} WHERE group_id ${G}`);
    const n = (await t.q('DELETE FROM groups WHERE is_demo RETURNING id')).length;
    for (const x of ['notifications', 'push_subs', 'sessions']) await t.q(`DELETE FROM ${x} WHERE user_id ${U}`);
    return { groups: n, users: (await t.q('DELETE FROM users WHERE is_demo RETURNING id')).length };
  });
}
