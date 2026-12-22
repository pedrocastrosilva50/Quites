import { createApp, type AppOptions } from '../server/app.ts';
import { migrate, openDb, type DB } from '../server/db.ts';

export const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
export async function newDb(): Promise<DB> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) { const db = await openDb({}); await migrate(db, 'migrations'); return db; }
  const schema = 't' + Math.random().toString(36).slice(2, 10), boot = await openDb({ url });
  await boot.exec(`CREATE SCHEMA ${schema}`); await boot.close();
  const db = await openDb({ url: `${url}${url.includes('?') ? '&' : '?'}options=${encodeURIComponent('-c search_path=' + schema)}` });
  await migrate(db, 'migrations');
  return db;
}
export async function newApp(extra: Partial<AppOptions> = {}, db?: DB) {
  const d = db ?? (await newDb());
  const { app, reminders } = createApp({ db: d, secret: SECRET, proxyHops: 1, ...extra });
  return { app, db: d, reminders };
}
type App = Awaited<ReturnType<typeof newApp>>['app'];
let ipSeq = 1;
export class Device { // uma sessão de navegador independente
  cookie = ''; id = ''; code = ''; name = ''; ip = `10.0.${ipSeq >> 8}.${ipSeq++ & 255}`; // cada aparelho com seu IP
  constructor(public app: App) {}
  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { 'x-quites': '1', cookie: this.cookie, 'x-forwarded-for': this.ip, ...headers };
    let b: any;
    if (body instanceof FormData) b = body; else if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = 'application/json'; }
    const r = await this.app.request('/api' + path, { method, headers: h, body: b });
    const c = r.headers.get('set-cookie'); if (c) this.cookie = c.split(';')[0];
    return r;
  }
  async call(method: string, path: string, body?: unknown) { const r = await this.raw(method, path, body); return { status: r.status, body: (await r.json()) as any }; }
  async ok(method: string, path: string, body?: unknown) { const r = await this.call(method, path, body); if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; }
  static async enter(app: App, name: string) { const d = new Device(app); const r = await d.ok('POST', '/session', { name }); d.id = r.user.id; d.code = r.code; d.name = name; return d; }
}
export const PNG = (n = 0) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n, 1, 2, 3])], 'c.png', { type: 'image/png' });
let seq = 0; export const cid = () => `cliente-${Date.now()}-${++seq}`;

/** Cria grupo com o primeiro nome como administrador; os outros entram pelo convite. */
export async function group(app: App, names: string[], o: any = {}) {
  const ds = await Promise.all(names.map((n) => Device.enter(app, n)));
  const { id } = await ds[0].ok('POST', '/groups', { name: 'Grupo de teste', type: 'viagem', categories: ['hospedagem', 'combustivel', 'pedagios', 'mercado', 'bebidas'], features: ['orcamento', 'lista', 'checklist', 'carros', 'estadias', 'assistente'], ...o });
  const { token } = await ds[0].ok('POST', `/groups/${id}/invites`, {});
  for (const d of ds.slice(1)) await d.ok('POST', `/invites/${token}/join`, {});
  const snap = (d = ds[0]) => d.ok('GET', `/groups/${id}`);
  const s = await snap(), cat = Object.fromEntries(s.categories.map((c: any) => [c.slug, c.id]));
  const exp = (d: Device, x: any) => d.call('POST', `/groups/${id}/expenses`, { clientId: cid(), payerId: d.id, description: 'Despesa ' + ++seq, date: '2026-12-01', categoryId: cat.mercado, ...x });
  const owe = async (a: Device, b: Device) => (await snap(ds[0])).ledger.filter((l: any) => l.debtor === a.id && l.creditor === b.id).reduce((t: number, l: any) => t + l.cents, 0);
  const pay = (d: Device, to: Device, cents: number, n = 0) => { const f = new FormData(); f.set('creditorId', to.id); f.set('cents', String(cents)); f.set('clientId', cid()); f.set('file', PNG(n)); return d.call('POST', `/groups/${id}/payments`, f); };
  return { id, ds, token, cat, snap, exp, owe, pay, path: `/groups/${id}` };
}
export const equal = (...d: Device[]) => ({ mode: 'igual', ids: d.map((x) => x.id) });
