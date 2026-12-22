import type { DB, Q } from './db.ts';

/** Apaga de vez os grupos indicados. É o único caminho que remove linhas do livro de obrigações. */
export async function eraseGroups(t: Q, ids: string[]) {
  if (!ids.length) return 0;
  const G = 'group_id = ANY($1::text[])', del = (sql: string) => t.q(sql, [ids]);
  await t.q(`SELECT set_config('quites.limpeza_demo','sim',true)`); // libera a trava do livro só nesta transação
  for (const x of ['assistant_messages', 'notifications', 'audit', 'estimates', 'conversions', 'plans', 'checklist_items', 'shopping_items', 'budget_lines']) await del(`DELETE FROM ${x} WHERE ${G}`);
  await del(`DELETE FROM proposal_approvals WHERE proposal_id IN (SELECT id FROM proposals WHERE ${G})`);
  for (const x of ['proposals', 'payments', 'ledger']) await del(`DELETE FROM ${x} WHERE ${G}`);
  await del(`DELETE FROM expense_shares WHERE expense_id IN (SELECT id FROM expenses WHERE ${G})`);
  for (const x of ['expenses', 'attachments', 'subgroups', 'categories', 'invites', 'reconnects', 'members']) await del(`DELETE FROM ${x} WHERE ${G}`);
  return (await del('DELETE FROM groups WHERE id = ANY($1::text[]) RETURNING id')).length;
}
export const TRASH_DAYS = 30;
/** Limpa grupos excluídos há mais de 30 dias. */
export const purgeDeleted = (db: DB) => db.tx(async (t) => eraseGroups(t, (await t.q(`SELECT id FROM groups WHERE deleted_at < now() - make_interval(days=>$1) FOR UPDATE`, [TRASH_DAYS])).map((r) => r.id)));
