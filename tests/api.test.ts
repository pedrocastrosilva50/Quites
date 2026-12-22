import { beforeAll, describe, expect, it } from 'vitest';
import { cid, Device, equal, group, newApp, PNG, SECRET } from './helpers.ts';
import { parsePix } from '../shared/pix.ts';
import { clearDemo, createDemo } from '../server/demo.ts';
import { purgeDeleted } from '../server/erase.ts';

let app: any, db: any, reminders: any;
beforeAll(async () => { ({ app, db, reminders } = await newApp()); });

describe('T01: persistência da divisão', () => {
  it('fecha ao centavo e continua igual ao reabrir', async () => {
    const G = await group(app, ['Ana', 'Bia', 'Caio']), [a, b, c] = G.ds;
    expect((await G.exp(a, { cents: 10000, split: equal(c, b, a) })).status).toBe(201);
    const s1 = await G.snap(b), s2 = await G.snap(c);
    expect(s1.expenses[0].shares).toEqual([{ userId: a.id, cents: 3334 }, { userId: b.id, cents: 3333 }, { userId: c.id, cents: 3333 }]);
    expect(s2.expenses[0].shares).toEqual(s1.expenses[0].shares);
    expect(await G.owe(b, a)).toBe(3333); expect(await G.owe(a, a)).toBe(0);
  });
  it('T02: o servidor recusa 110% e valores que não fecham', async () => {
    const G = await group(app, ['Ana', 'Bia', 'Caio']), [a, b, c] = G.ds;
    expect((await G.exp(a, { cents: 24000, split: { mode: 'porcentagem', bps: { [a.id]: 5000, [b.id]: 3000, [c.id]: 3000 } } })).status).toBe(422);
    expect((await G.exp(a, { cents: 24000, split: { mode: 'porcentagem', bps: { [a.id]: 5000, [b.id]: 3000, [c.id]: 2000 } } })).status).toBe(201);
    expect(await G.owe(b, a)).toBe(7200); expect(await G.owe(c, a)).toBe(4800);
    expect((await G.snap()).expenses).toHaveLength(1);
  });
  it('quem paga pelos outros sem consumir recebe tudo', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds;
    await G.exp(a, { cents: 5000, split: equal(b) });
    expect(await G.owe(b, a)).toBe(5000);
  });
});

async function opposite() { // Pedro deve 200 a Augusto; Augusto deve 100 a Pedro
  const G = await group(app, ['Augusto', 'Pedro', 'Terceiro']), [aug, ped, ter] = G.ds;
  await G.exp(aug, { cents: 40000, split: equal(aug, ped) });
  await G.exp(ped, { cents: 20000, split: equal(aug, ped), date: '2026-12-03' });
  const propose = (d = ped) => d.call('POST', `${G.path}/proposals`, { otherId: d === ped ? aug.id : ped.id, iOwe: d === ped ? 20000 : 10000, theyOwe: d === ped ? 10000 : 20000 });
  const bal = async () => [await G.owe(ped, aug), await G.owe(aug, ped)];
  return { ...G, aug, ped, ter, propose, bal };
}
describe('T03: abatimento com consentimento', () => {
  it('pendente e recusado mantêm as duas dívidas', async () => {
    const x = await opposite();
    expect(await x.bal()).toEqual([20000, 10000]);
    const { body } = await x.propose();
    expect(await x.bal()).toEqual([20000, 10000]);
    expect((await x.ped.call('POST', `${x.path}/proposals/${body.id}/aprovar`)).status).toBe(403); // quem propôs não aprova duas vezes
    expect((await x.ter.call('POST', `${x.path}/proposals/${body.id}/aprovar`)).status).toBe(403);
    await x.aug.ok('POST', `${x.path}/proposals/${body.id}/recusar`);
    expect(await x.bal()).toEqual([20000, 10000]);
    expect((await x.aug.call('POST', `${x.path}/proposals/${body.id}/aprovar`)).status).toBe(409);
  });
  it('segunda aprovação aplica uma única vez, mesmo com cliques simultâneos', async () => {
    const x = await opposite(), { body } = await x.propose();
    const rs = await Promise.all(Array.from({ length: 8 }, () => x.aug.call('POST', `${x.path}/proposals/${body.id}/aprovar`)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(await x.bal()).toEqual([10000, 0]);
    const s = await x.snap();
    expect(s.ledger.filter((l: any) => l.kind === 'abatimento')).toHaveLength(2);
    expect(s.proposals[0].approvals.map((a: any) => a.userId).sort()).toEqual([x.aug.id, x.ped.id].sort());
    expect(s.expenses.reduce((a: number, e: any) => a + e.cents, 0)).toBe(60000); // total gasto intacto
  });
  it('mudança de saldo invalida e exige nova aprovação', async () => {
    const x = await opposite(), { body } = await x.propose();
    await x.exp(x.aug, { cents: 1000, split: equal(x.aug, x.ped), date: '2026-12-10' });
    expect((await x.snap()).proposals[0].status).toBe('invalidada');
    expect((await x.aug.call('POST', `${x.path}/proposals/${body.id}/aprovar`)).status).toBe(409);
    expect(await x.bal()).toEqual([20500, 10000]);
  });
  it('propostas simultâneas dos dois lados: só uma fica aberta', async () => {
    const x = await opposite(), rs = await Promise.all([x.propose(x.ped), x.propose(x.aug)]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await x.snap()).proposals.filter((p: any) => p.status === 'aberta')).toHaveLength(1);
  });
  it('proposta com valores desatualizados na tela é recusada', async () => {
    const x = await opposite();
    expect((await x.ped.call('POST', `${x.path}/proposals`, { otherId: x.aug.id, iOwe: 19999, theyOwe: 10000 })).body.error).toBe('mudou');
  });
});

describe('T04: pagamento com comprovante', () => {
  it('só o credor dá a baixa; recusa e reenvio funcionam', async () => {
    const x = await opposite(), pr = await x.propose();
    await x.aug.ok('POST', `${x.path}/proposals/${pr.body.id}/aprovar`);
    const p1 = await x.pay(x.ped, x.aug, 10000);
    expect(p1.status).toBe(201); expect(await x.bal()).toEqual([10000, 0]);
    const act = (d: Device, id: string, a: string, b = {}) => d.call('POST', `${x.path}/payments/${id}/${a}`, b);
    expect((await act(x.ter, p1.body.id, 'confirmar')).status).toBe(403);
    expect((await act(x.ped, p1.body.id, 'confirmar')).status).toBe(403);
    expect((await x.pay(x.ped, x.aug, 1)).status).toBe(409); // valor já reservado
    expect((await act(x.aug, p1.body.id, 'recusar')).status).toBe(422); // precisa de motivo
    expect((await act(x.aug, p1.body.id, 'recusar', { reason: 'Não caiu na conta' })).status).toBe(200);
    expect(await x.bal()).toEqual([10000, 0]);
    const p2 = await x.pay(x.ped, x.aug, 10000, 2);
    await Promise.all(Array.from({ length: 5 }, () => act(x.aug, p2.body.id, 'confirmar')));
    expect(await x.bal()).toEqual([0, 0]);
    const s = await x.snap();
    expect(s.ledger.filter((l: any) => l.kind === 'pagamento')).toHaveLength(1);
    expect(s.expenses.reduce((a: number, e: any) => a + e.cents, 0)).toBe(60000);
  });
  it('valor aguardando confirmação não pode ser abatido', async () => {
    const x = await opposite(), { body } = await x.propose();
    await x.pay(x.ped, x.aug, 15000);
    expect((await x.snap()).proposals[0].status).toBe('invalidada');
    expect((await x.aug.call('POST', `${x.path}/proposals/${body.id}/aprovar`)).status).toBe(409);
    const again = await x.ped.ok('POST', `${x.path}/proposals`, { otherId: x.aug.id, iOwe: 5000, theyOwe: 10000 });
    expect((await x.snap()).proposals.find((p: any) => p.id === again.id).cents).toBe(5000);
  });
  it('editar depois do acerto gera devolução rastreável, sem refazer o pagamento', async () => {
    const x = await opposite(), p = await x.pay(x.ped, x.aug, 20000);
    await x.aug.ok('POST', `${x.path}/payments/${p.body.id}/confirmar`, {});
    const e = (await x.snap()).expenses.find((v: any) => v.cents === 40000);
    await x.aug.ok('PUT', `${x.path}/expenses/${e.id}`, { ...e, cents: 30000, version: e.version });
    expect(await x.bal()).toEqual([0, 15000]); // 100 de antes + 50 pagos a mais
    const s = await x.snap();
    expect(s.payments[0]).toMatchObject({ status: 'confirmado', cents: 20000 });
    expect(s.ledger.filter((l: any) => l.kind === 'devolucao')).toHaveLength(2);
  });
});

describe('edição, cancelamento e conflitos', () => {
  it('versão antiga não sobrescreve a nova; troca de pagador refaz as dívidas', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds;
    await G.exp(a, { cents: 10000, split: equal(a, b) });
    const e = (await G.snap()).expenses[0];
    await a.ok('PUT', `${G.path}/expenses/${e.id}`, { ...e, payerId: b.id });
    expect([await G.owe(b, a), await G.owe(a, b)]).toEqual([0, 5000]);
    expect((await a.call('PUT', `${G.path}/expenses/${e.id}`, { ...e, cents: 1 })).body.error).toBe('versao');
    expect((await b.call('PUT', `${G.path}/expenses/${e.id}`, { ...e, version: 2 })).status).toBe(403); // não é autora nem admin
    await a.ok('POST', `${G.path}/expenses/${e.id}/cancel`, { version: 2 });
    expect(await G.owe(a, b)).toBe(0);
    const h = await a.ok('GET', `${G.path}/history`);
    const ed = h.find((x: any) => x.action === 'despesa_editada');
    expect([ed.before.pagador, ed.after.pagador, ed.actorName]).toEqual([a.id, b.id, 'Ana']);
  });
  it('o livro financeiro não aceita alteração nem exclusão', async () => {
    await expect(db.q('DELETE FROM ledger')).rejects.toThrow(); await expect(db.q('UPDATE ledger SET cents=1')).rejects.toThrow();
  });
  it('reembolso reduz o gasto e gera a obrigação inversa', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds;
    await G.exp(a, { cents: 10000, split: equal(a, b) });
    await G.exp(a, { cents: 4000, split: equal(a, b), kind: 'reembolso', date: '2026-12-08' });
    expect([await G.owe(b, a), await G.owe(a, b)]).toEqual([5000, 2000]);
    expect((await a.ok('GET', '/home')).groups[0].spent).toBe(6000);
  });
});

describe('T05 e T06 pela API', () => {
  it('T05: carro vira despesa uma vez só e o outro carro não participa', async () => {
    const G = await group(app, ['A', 'B', 'C', 'D', 'E', 'F']), four = G.ds.slice(0, 4), ids = four.map((d) => d.id);
    const { id } = await four[0].ok('POST', `${G.path}/plans`, { kind: 'carro', name: 'Carro 1', data: { distM: 400000, includesReturn: true, hasReturn: true, kmlMil: 10000, priceMil: 6000, tollOut: 3000, tollBack: 3000, out: ids, back: ids } });
    expect((await four[0].call('POST', `${G.path}/plans`, { kind: 'carro', name: 'X', data: { distM: 1000, includesReturn: true, hasReturn: true, kmlMil: 10000, priceMil: 6000, tollOut: 0, tollBack: 0, out: ids, back: [] } })).status).toBe(422);
    expect((await G.snap()).ledger).toHaveLength(0); // estimativa não cria dívida
    const mk = (type: string, cents: number, c: string, date: string) => G.exp(four[0], { cents, categoryId: G.cat[c], split: equal(...four), source: { type, id }, date, description: c });
    expect((await mk('carro_combustivel', 24000, 'combustivel', '2026-12-01')).status).toBe(201);
    expect((await mk('carro_pedagio', 6000, 'pedagios', '2026-12-01')).status).toBe(201);
    expect((await mk('carro_combustivel', 24500, 'combustivel', '2026-12-09')).body.error).toBe('ja_convertido');
    const s = await G.snap(), tot = (u: string) => s.expenses.flatMap((e: any) => e.shares).filter((x: any) => x.userId === u).reduce((a: number, x: any) => a + x.cents, 0);
    expect(G.ds.map((d) => tot(d.id))).toEqual([7500, 7500, 7500, 7500, 0, 0]);
  });
  it('T06: estadias e compra para três de oito', async () => {
    const G = await group(app, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']), [a, b, c, , e] = G.ds;
    await G.exp(a, { cents: 120000, categoryId: G.cat.hospedagem, split: { mode: 'noites', nights: { [a.id]: 3, [b.id]: 2, [c.id]: 1 } } });
    await G.exp(a, { cents: 18000, split: equal(b, c, e), date: '2026-12-06' });
    const s = await G.snap();
    expect(s.expenses.find((x: any) => x.cents === 120000).shares.map((x: any) => x.cents)).toEqual([60000, 40000, 20000]);
    expect(s.expenses.find((x: any) => x.cents === 18000).shares).toEqual([b, c, e].map((d) => ({ userId: d.id, cents: 6000 })));
  });
});

describe('T07: acesso, código e categorias', () => {
  it('recupera em outro aparelho e o código antigo morre na renovação', async () => {
    const G = await group(app, ['Ana', 'Bia']), b = G.ds[1], other = new Device(app);
    expect((await other.ok('POST', '/recover', { code: b.code.toLowerCase().replaceAll('-', ' ') })).user.id).toBe(b.id);
    expect((await other.ok('GET', '/home')).groups.map((g: any) => g.id)).toEqual([G.id]);
    const { code } = await other.ok('POST', '/me/code', { endOthers: true });
    expect((await b.call('GET', '/me')).status).toBe(401);
    expect((await new Device(app).call('POST', '/recover', { code: b.code })).status).toBe(401);
    expect((await new Device(app).call('POST', '/recover', { code })).status).toBe(200);
    expect(JSON.stringify(await db.q('SELECT * FROM users WHERE id=$1', [b.id]))).not.toContain(code);
  });
  it('limita tentativas de código', async () => {
    const x = await newApp(), d = new Device(x.app), r: number[] = [];
    for (let i = 0; i < 10; i++) r.push((await d.call('POST', '/recover', { code: 'AAAA-AAAA-AAAA-AAAA-AAA' + (i % 10) })).status);
    expect(r.slice(0, 8)).toEqual(Array(8).fill(401)); expect(r[9]).toBe(429);
  });
  it('convidado não altera categorias pela API; administrador desativa sem perder histórico', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds, k = G.cat.bebidas;
    await G.exp(b, { cents: 5000, categoryId: k, split: equal(a, b) });
    for (const [m, p, d] of [['PATCH', `/categories/${k}`, { active: false }], ['POST', '/categories', { name: 'X' }], ['PUT', '/features', { features: [] }], ['POST', '/invites', {}], ['PATCH', `/members/${b.id}`, { role: 'admin' }], ['POST', '/status', { status: 'encerrando' }], ['PATCH', '', { name: 'X' }]] as const)
      expect((await b.call(m, G.path + p, d)).status, p).toBe(403);
    await a.ok('PATCH', `${G.path}/categories/${k}`, { active: false });
    const s = await G.snap();
    expect(s.expenses[0].categoryId).toBe(k); expect(await G.owe(a, b)).toBe(2500);
    expect((await G.exp(a, { cents: 100, categoryId: k, split: equal(a) })).body.error).toBe('categoria_desativada');
    await b.ok('PUT', `${G.path}/expenses/${s.expenses[0].id}`, { ...s.expenses[0], description: 'Cerveja' }); // histórico segue editável
    const re = await a.ok('POST', `${G.path}/categories`, { slug: 'bebidas' });
    expect(re.id).toBe(k); expect((await G.snap()).categories.filter((c: any) => c.slug === 'bebidas')).toHaveLength(1);
  });
  it('convite revogado não entra; convite não entrega a identidade de ninguém', async () => {
    const G = await group(app, ['Ana', 'Bia']), inv = (await G.snap()).invites[0];
    const c = await Device.enter(app, 'Bia'); await c.ok('POST', `/invites/${G.token}/join`, {});
    expect(c.id).not.toBe(G.ds[1].id); expect((await G.snap()).members).toHaveLength(3);
    await G.ds[0].ok('DELETE', `${G.path}/invites/${inv.id}`);
    const d = await Device.enter(app, 'Zé');
    expect((await d.call('POST', `/invites/${G.token}/join`, {})).status).toBe(410);
    expect((await d.call('GET', G.path)).status).toBe(404);
  });
  it('remover integrante preserva o financeiro e deixa acertar as contas', async () => {
    const G = await group(app, ['Ana', 'Bia', 'Caio']), [a, b, c] = G.ds;
    await G.exp(a, { cents: 3000, split: equal(a, b, c) }); await G.exp(a, { cents: 700, split: equal(a, c), date: '2026-12-09' });
    await a.ok('PATCH', `${G.path}/members/${b.id}`, { active: false });
    expect(await G.owe(b, a)).toBe(1000);
    const s = await G.snap(b); expect(s.expenses).toHaveLength(1); expect(s.invites).toEqual([]);
    expect((await G.exp(b, { cents: 100, split: equal(b) })).status).toBe(403);
    expect((await G.exp(a, { cents: 100, split: equal(b) })).status).toBe(422);
    const p = await G.pay(b, a, 1000); expect(p.status).toBe(201);
    await a.ok('POST', `${G.path}/payments/${p.body.id}/confirmar`, {}); expect(await G.owe(b, a)).toBe(0);
    expect((await a.call('PATCH', `${G.path}/members/${a.id}`, { role: 'membro' })).body.error).toBe('ultimo_admin');
  });
  it('recusa pedido sem o cabeçalho próprio (CSRF) e sem sessão', async () => {
    const a = await Device.enter(app, 'Ana');
    expect((await a.raw('PATCH', '/me', { name: 'X' }, { 'x-quites': '' })).status).toBe(403);
    expect((await new Device(app).call('GET', '/home')).status).toBe(401);
  });
});

describe('T08 e T09: reenvio, duplicatas e conversão', () => {
  it('reenviar a mesma operação cria um lançamento só', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds, x = { clientId: cid(), cents: 4200, split: equal(a, b), description: 'Gelo' };
    const rs = await Promise.all(Array.from({ length: 6 }, () => G.exp(a, x)));
    expect(new Set(rs.map((r) => r.body.id)).size).toBe(1); expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await G.snap(b)).expenses).toHaveLength(1); expect(await G.owe(b, a)).toBe(2100);
  });
  it('avisa da despesa parecida e aceita confirmação', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds, x = { cents: 4200, split: equal(a, b), description: 'Mercado do Zé' };
    await G.exp(a, x);
    const r = await G.exp(b, { ...x, description: 'mercado zé' });
    expect(r.body).toMatchObject({ error: 'possivel_duplicata' }); expect(r.body.similar[0].why).toContain('descrição parecida');
    expect((await G.exp(b, { ...x, description: 'mercado zé', confirmDuplicate: true })).status).toBe(201);
    const f = () => { const d = new FormData(); d.set('file', PNG(9)); return d; };
    const n1 = await a.ok('POST', `${G.path}/attachments`, f()), n2 = await b.ok('POST', `${G.path}/attachments`, f());
    await G.exp(a, { cents: 111, split: equal(a), attachmentId: n1.id });
    expect((await G.exp(b, { cents: 222, split: equal(b), attachmentId: n2.id, date: '2026-10-01' })).body.similar[0].why).toEqual(['mesmo anexo']);
  });
  it('compra da lista vira despesa uma vez; cancelar libera de novo', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds;
    const i = await a.ok('POST', `${G.path}/shopping`, { name: 'Carvão', qty: '3 sacos', estCents: 6000, categoryId: G.cat.mercado }), j = await a.ok('POST', `${G.path}/shopping`, { name: 'Gelo' });
    const src = { type: 'lista', ids: [i.id, j.id] };
    const rs = await Promise.all([G.exp(a, { cents: 5790, split: equal(a, b), source: src }), G.exp(b, { cents: 5791, split: equal(a, b), source: src })]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    const s = await G.snap(); expect(s.expenses).toHaveLength(1); expect(s.shopping.every((x: any) => x.expenseId === s.expenses[0].id)).toBe(true);
    await a.ok('POST', `${G.path}/expenses/${s.expenses[0].id}/cancel`, { version: 1 });
    expect((await G.snap()).shopping.every((x: any) => x.expenseId === null)).toBe(true);
  });
  it('recusa arquivo que não é imagem nem PDF', async () => {
    const G = await group(app, ['Ana']), f = new FormData(); f.set('file', new File(['<script>'], 'x.png', { type: 'image/png' }));
    expect((await G.ds[0].call('POST', `${G.path}/attachments`, f)).status).toBe(415);
  });
});

describe('T10: simulação salva não gera dívida', () => {
  it('vira orçamento, com categoria desativada fora', async () => {
    const G = await group(app, ['Ana', 'Bia']), a = G.ds[0];
    const item = (id: string, category: string, likely: number) => ({ id, name: id, category, basis: 'grupo', qty: 1, likely, who: 'todos', origin: 'informado' });
    const r = await a.ok('POST', `${G.path}/estimates`, { estimate: { title: 'x', days: 5, travelers: Array.from({ length: 8 }, (_, i) => ({ id: 'v' + i, name: 'V' + i, nights: 4 })), cars: [], items: [item('casa', 'hospedagem', 320000), item('lancha', 'passeios', 200000)] } });
    expect(r).toMatchObject({ version: 1, likely: 320000, people: 8 });
    const s = await G.snap(); expect(s.ledger).toEqual([]); expect(s.expenses).toEqual([]); expect(s.budget).toEqual([{ categoryId: G.cat.hospedagem, cents: 320000 }]);
  });
  it('sem chave, o assistente avisa que está indisponível', async () => {
    const G = await group(app, ['Ana']);
    expect(await G.ds[0].ok('GET', `${G.path}/assistant`)).toMatchObject({ available: false });
    expect(await G.ds[0].call('POST', `${G.path}/assistant`, { text: 'oi' })).toMatchObject({ status: 503, body: { error: 'ia_indisponivel' } });
  });
});

describe('T11: Pix, comprovante, cobrança, encerramento e PDF', () => {
  it('gera o Pix da dívida e protege o comprovante', async () => {
    const G = await group(app, ['Augusto', 'Pedro', 'Terceiro']), [aug, ped, ter] = G.ds;
    await G.exp(aug, { cents: 20000, split: equal(aug, ped) });
    expect(await ped.ok('GET', `${G.path}/pix/${aug.id}`)).toMatchObject({ configured: false, cents: 10000 });
    await aug.ok('PUT', '/me/pix', { type: 'cpf', key: '529.982.247-25', name: 'Augusto Teste', city: 'Osasco' });
    const p = await ped.ok('GET', `${G.path}/pix/${aug.id}`);
    expect(parsePix(p.code)).toMatchObject({ key: '52998224725', cents: 10000, name: 'Augusto Teste', city: 'Osasco', crcOk: true });
    expect(p.key).toBe('***.982.247-**');
    expect((await ter.call('GET', `${G.path}/pix/${aug.id}`)).status).toBe(409); // quem não deve não vê a chave
    expect(JSON.stringify(await db.q('SELECT pix_enc FROM users WHERE id=$1', [aug.id]))).not.toContain('52998224725');

    const pay = await G.pay(ped, aug, 10000, 7), proof = (await G.snap(aug)).payments[0].proofId;
    expect((await aug.raw('GET', `/attachments/${proof}`)).status).toBe(200); expect((await ped.raw('GET', `/attachments/${proof}`)).status).toBe(200);
    expect((await ter.raw('GET', `/attachments/${proof}`)).status).toBe(404); // mesmo grupo, fora da dívida
    const out = await group(app, ['De fora']);
    expect((await out.ds[0].raw('GET', `/attachments/${proof}`)).status).toBe(404); expect((await new Device(app).raw('GET', `/attachments/${proof}`)).status).toBe(401);
    expect((await G.snap(ter)).payments[0].proofId).toBeNull();

    expect((await aug.call('POST', `${G.path}/status`, { status: 'quitado' })).body).toMatchObject({ error: 'pendencias', debts: 1, payments: 1 });
    await aug.ok('POST', `${G.path}/payments/${pay.body.id}/confirmar`, {});
    await aug.ok('POST', `${G.path}/status`, { status: 'quitado' });
    expect((await G.exp(aug, { cents: 1, split: equal(aug) })).status).toBe(409);
    const pdf = await ter.raw('GET', `${G.path}/relatorio.pdf`), buf = Buffer.from(await pdf.arrayBuffer());
    expect(pdf.headers.get('content-type')).toBe('application/pdf'); expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.toString('latin1')).not.toContain(proof);
  });
  it('cobrança e lembrete não se repetem e somem quando a dívida é paga', async () => {
    const G = await group(app, ['Augusto', 'Pedro']), [aug, ped] = G.ds;
    await G.exp(aug, { cents: 20000, split: equal(aug, ped) });
    expect((await aug.ok('POST', `${G.path}/charge`, { debtorId: ped.id })).sent).toBe(true); expect((await aug.ok('POST', `${G.path}/charge`, { debtorId: ped.id })).sent).toBe(false);
    expect((await ped.call('POST', `${G.path}/charge`, { debtorId: aug.id })).status).toBe(409);
    await db.tx(async (t: any) => { await t.q(`SELECT set_config('session_replication_role','replica',true)`); await t.q(`UPDATE ledger SET created_at=now()-interval '5 days' WHERE group_id=$1`, [G.id]); });
    await reminders(); await reminders();
    const n = async () => (await ped.ok('GET', '/notifications')).filter((x: any) => ['cobranca', 'lembrete'].includes(x.type)).map((x: any) => x.type).sort();
    expect(await n()).toEqual(['cobranca', 'lembrete']);
    const p = await G.pay(ped, aug, 10000); expect(await n()).toEqual([]);
    await aug.ok('POST', `${G.path}/payments/${p.body.id}/confirmar`, {}); await reminders(); expect(await n()).toEqual([]);
  });
  it('avisos no aparelho: envia aos envolvidos e só aceita serviços conhecidos', async () => {
    const sent: any[] = [], x = await newApp({ push: { publicKey: 'k', send: async (s, p) => { sent.push([s.endpoint, JSON.parse(p).title]); return 'ok'; } } });
    const G = await group(x.app, ['Ana', 'Bia']), [a, b] = G.ds;
    expect((await b.call('POST', '/push', { endpoint: 'https://127.0.0.1/x', keys: { p256dh: 'a', auth: 'b' } })).status).toBe(422);
    await b.ok('POST', '/push', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'a', auth: 'b' } });
    await G.exp(a, { cents: 1000, split: equal(a, b) }); await new Promise((r) => setTimeout(r, 50));
    expect(sent).toEqual([['https://fcm.googleapis.com/fcm/send/abc', 'Ana lançou R$ 10,00']]);
  });
});

describe('excluir e arquivar', () => {
  it('só administrador exclui, só sem despesas; some para todos e pode voltar', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds;
    await G.exp(a, { cents: 1000, split: equal(a, b) });
    expect((await b.call('DELETE', G.path)).status).toBe(403); expect((await a.call('DELETE', G.path)).body).toMatchObject({ error: 'tem_despesas', count: 1 });
    const e = (await G.snap()).expenses[0]; await a.ok('POST', `${G.path}/expenses/${e.id}/cancel`, { version: 1 });
    await a.ok('DELETE', G.path);
    for (const d of [a, b]) { expect((await d.ok('GET', '/home')).groups).toEqual([]); expect((await d.call('GET', G.path)).body.error).toBe('grupo_excluido'); expect((await d.ok('GET', '/pulse')).revs).toEqual({}); }
    expect((await G.exp(a, { cents: 1, split: equal(a) })).status).toBe(410); expect((await new Device(app).call('GET', '/invites/' + G.token)).status).toBe(410);
    expect((await b.ok('GET', '/notifications'))[0].title).toBe('Ana excluiu o grupo Grupo de teste');
    expect((await b.ok('GET', '/home')).trash).toEqual([]); expect((await b.call('POST', `${G.path}/restore`, {})).status).toBe(403);
    expect((await a.ok('GET', '/home')).trash).toHaveLength(1); await a.ok('POST', `${G.path}/restore`, {}); expect((await b.ok('GET', '/home')).groups).toHaveLength(1);
  });
  it('o grupo de teste do roteiro: abatimento, pagamento, outra pessoa removida, despesas canceladas', async () => {
    const x = await opposite(), pr = await x.propose(); await x.aug.ok('POST', `${x.path}/proposals/${pr.body.id}/aprovar`);
    const p = await x.pay(x.ped, x.aug, 10000); expect((await x.aug.call('DELETE', x.path)).status).toBe(409); await x.aug.ok('POST', `${x.path}/payments/${p.body.id}/confirmar`, {});
    for (const d of [x.ped, x.ter]) await x.aug.ok('PATCH', `${x.path}/members/${d.id}`, { active: false });
    expect((await x.aug.call('POST', `${x.path}/leave`, {})).body.error).toBe('sozinho');
    for (const e of (await x.snap()).expenses) await x.aug.ok('POST', `${x.path}/expenses/${e.id}/cancel`, { version: e.version });
    expect(await x.bal()).toEqual([0, 10000]); // os R$ 100 pagos viram devolução
    await x.aug.ok('DELETE', x.path); expect((await x.aug.ok('GET', '/home')).debts).toEqual([]);
    expect((await x.ped.ok('GET', '/notifications'))[0].body).toContain('Você tem valor em aberto'); expect((await x.ter.ok('GET', '/home')).trash).toEqual([]);
    await x.ped.ok('POST', `${x.path}/restore`, {}); expect(await x.bal()).toEqual([0, 10000]); // quem tem dinheiro em jogo recupera tudo
  });
  it('depois de 30 dias apaga de vez, e só o que foi excluído', async () => {
    const G = await group(app, ['Ana']), K = await group(app, ['Bia']); await G.ds[0].ok('DELETE', G.path);
    expect(await purgeDeleted(db)).toBe(0); await db.q(`UPDATE groups SET deleted_at=now()-interval '31 days' WHERE id=$1`, [G.id]); expect(await purgeDeleted(db)).toBe(1);
    expect(await db.q('SELECT 1 FROM members WHERE group_id=$1', [G.id])).toEqual([]); expect((await K.snap()).id).toBe(K.id); await expect(db.q('DELETE FROM ledger')).rejects.toThrow();
  });
  it('arquivar vale só para quem arquivou, exige contas acertadas e volta se surgir dívida', async () => {
    const G = await group(app, ['Ana', 'Bia']), [a, b] = G.ds, home = async (d: Device) => (await d.ok('GET', '/home')).groups[0].archived;
    await b.ok('POST', `${G.path}/archive`, { archived: true }); expect([await home(a), await home(b)]).toEqual([false, true]);
    await G.exp(a, { cents: 1000, split: equal(a, b) }); expect(await home(b)).toBe(false);
    expect((await b.call('POST', `${G.path}/archive`, { archived: true })).body.error).toBe('pendencias');
  });
});

describe('link de reconexão', () => {
  const setup = async () => {
    const G = await group(app, ['Ana', 'Bia', 'Caio']), [a, b, c] = G.ds; await b.ok('PUT', '/me/pix', { type: 'email', key: 'bia@exemplo.com', name: 'Bia', city: 'Osasco' });
    const O = await group(app, ['Outro']); await b.ok('POST', `/invites/${O.token}/join`, {});
    await G.exp(b, { cents: 3000, split: equal(a, b, c) }); await G.exp(a, { cents: 900, split: equal(a, b, c), date: '2026-12-09' });
    const { token } = await a.ok('POST', `${G.path}/members/${b.id}/reconnect`, {}); return { G, O, a, b, c, token, novo: new Device(app) };
  };
  it('devolve a mesma pessoa, uma vez só, e só administrador cria', async () => {
    const x = await setup(); expect((await x.c.call('POST', `${x.G.path}/members/${x.b.id}/reconnect`, {})).status).toBe(403); expect((await x.a.call('POST', `${x.G.path}/members/${x.a.id}/reconnect`, {})).status).toBe(422);
    expect(await x.novo.ok('GET', '/reconnect/' + x.token)).toEqual({ name: 'Bia', group: 'Grupo de teste', by: 'Ana' });
    const rs = await Promise.all([x.novo, new Device(app), new Device(app)].map((d) => d.call('POST', '/reconnect/' + x.token, {}))); expect(rs.map((r) => r.status).sort()).toEqual([200, 410, 410]);
    expect(JSON.stringify(await db.q('SELECT * FROM reconnects'))).not.toContain(x.token);
  });
  it('nas primeiras 24 horas não vira porta de entrada para o resto da conta', async () => {
    const x = await setup(), n = x.novo; await n.ok('POST', '/reconnect/' + x.token, {}); const me = await n.ok('GET', '/me'); expect(me.id).toBe(x.b.id); expect(me.pix).toBeNull(); expect(me.limitedUntil).toBeTruthy();
    const h = await n.ok('GET', '/home'); expect(h.groups.map((g: any) => g.id)).toEqual([x.G.id]); expect(Object.keys((await n.ok('GET', '/pulse')).revs)).toEqual([x.G.id]);
    const p = await x.G.pay(x.c, x.b, 1000);
    for (const [m, u, b] of [['GET', x.O.path], ['GET', x.O.path + '/history'], ['POST', '/me/code', {}], ['PUT', '/me/pix', { type: 'email', key: 'ladrao@exemplo.com', name: 'X', city: 'Y' }], ['DELETE', '/me/pix'], ['GET', '/me/sessions'], ['PATCH', '/me', { name: 'X' }], ['POST', '/push', {}], ['POST', '/me/reconnect/ok', {}],
      ['POST', `${x.G.path}/payments/${p.body.id}/confirmar`, {}], ['POST', `${x.G.path}/proposals`, { otherId: x.a.id, iOwe: 300, theyOwe: 1000 }], ['POST', `${x.G.path}/leave`, {}], ['DELETE', x.G.path], ['POST', '/groups', { name: 'x', type: 'outro' }]] as const) expect((await n.call(m, u, b)).body.error, m + u).toBe('conta_em_espera');
    const proof = (await x.G.snap(x.b)).payments[0].proofId; expect((await n.raw('GET', `/attachments/${proof}`)).status).toBe(404); expect((await x.b.raw('GET', `/attachments/${proof}`)).status).toBe(200);
    expect((await x.G.exp(n, { payerId: x.b.id, cents: 500, split: equal(x.b), date: '2026-11-11' })).status).toBe(201); expect((await x.G.pay(n, x.a, 300)).status).toBe(201); // o dia a dia funciona
    await db.q(`UPDATE sessions SET limited_until=now()-interval '1 minute' WHERE user_id=$1 AND reconnect_id IS NOT NULL`, [x.b.id]);
    expect(await n.ok('GET', '/me')).toMatchObject({ limitedUntil: null, needsCode: true }); expect((await n.ok('GET', '/home')).groups).toHaveLength(2); await n.ok('POST', '/me/code', {}); expect((await n.ok('GET', '/me')).needsCode).toBe(false);
  });
  it('a dona avisa que não foi ela: derruba o intruso e trava novos links', async () => {
    const x = await setup(); expect((await x.b.ok('GET', '/me')).reconnect).toMatchObject({ by: 'Ana', usedAt: null }); await x.novo.ok('POST', '/reconnect/' + x.token, {});
    expect((await x.b.ok('GET', '/me')).reconnect.usedAt).toBeTruthy(); expect((await x.c.ok('GET', '/notifications'))[0].title).toBe('Bia entrou em um aparelho novo'); expect((await x.O.ds[0].ok('GET', '/notifications'))[0].title).toBe('Bia entrou em um aparelho novo');
    await x.b.ok('POST', '/me/reconnect/bloquear', {}); expect((await x.novo.call('GET', '/me')).status).toBe(401); expect((await x.b.ok('GET', '/me')).reconnect).toBeNull();
    expect((await x.a.call('POST', `${x.G.path}/members/${x.b.id}/reconnect`, {})).body.error).toBe('bloqueado'); expect((await x.a.ok('GET', '/notifications'))[0].title).toContain('bloqueou');
  });
  it('vence em 2 horas e um link novo cancela o anterior', async () => {
    const x = await setup(), n = await x.a.ok('POST', `${x.G.path}/members/${x.b.id}/reconnect`, {}); expect((await x.novo.call('POST', '/reconnect/' + x.token, {})).status).toBe(410);
    await db.q(`UPDATE reconnects SET expires_at=now()-interval '1 second' WHERE user_id=$1`, [x.b.id]); expect((await x.novo.call('POST', '/reconnect/' + n.token, {})).status).toBe(410);
  });
});

it('demonstração: cria, entra por código e limpa sem tocar em grupos reais', async () => {
  const G = await group(app, ['Real']), before = (await db.q('SELECT count(*)::int AS n FROM groups'))[0].n;
  const p = await createDemo(db, SECRET), d = new Device(app);
  await d.ok('POST', '/recover', { code: p[0].code }); expect((await d.ok('GET', '/home')).groups[0].is_demo).toBe(true);
  expect(await clearDemo(db)).toEqual({ groups: 1, users: 4 });
  expect((await db.q('SELECT count(*)::int AS n FROM groups'))[0].n).toBe(before); expect((await G.snap()).members).toHaveLength(1);
});
