import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import * as webpush from 'web-push';
import { createApp, type AppOptions } from './app.ts';
import { clearDemo, createDemo } from './demo.ts';
import { purgeDeleted } from './erase.ts';
import { migrate, openDb, type DB } from './db.ts';

const env = process.env, prod = env.NODE_ENV === 'production', root = resolve(env.QUITES_ROOT ?? process.cwd()), dataDir = resolve(env.DATA_DIR ?? join(root, 'data'));

function appSecret() {
  if (env.APP_SECRET) { if (env.APP_SECRET.length < 32) throw new Error('APP_SECRET precisa ter pelo menos 32 caracteres.'); return env.APP_SECRET; }
  if (env.DATABASE_URL) throw new Error('Defina APP_SECRET junto com DATABASE_URL. Sem ela, os códigos pessoais deixariam de funcionar a cada reinício.');
  const f = join(dataDir, 'segredo.txt');
  if (!existsSync(f)) { mkdirSync(dataDir, { recursive: true }); writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600 }); }
  return readFileSync(f, 'utf8').trim();
}
async function pushSetup(db: DB): Promise<AppOptions['push']> {
  let pub = env.VAPID_PUBLIC_KEY, priv = env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) { // gera uma vez e guarda no banco
    const [r] = await db.q(`SELECT value FROM settings WHERE key='vapid'`);
    if (r) ({ pub, priv } = JSON.parse(r.value));
    else { const k = webpush.generateVAPIDKeys(); pub = k.publicKey; priv = k.privateKey; await db.q(`INSERT INTO settings VALUES ('vapid',$1) ON CONFLICT DO NOTHING`, [JSON.stringify({ pub, priv })]); }
  }
  webpush.setVapidDetails(env.VAPID_SUBJECT ?? 'https://example.com/contato', pub!, priv!);
  return { publicKey: pub!, send: async (s, payload) => {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, timeout: 8000 }); return 'ok'; }
    catch (e: any) { return e?.statusCode === 404 || e?.statusCode === 410 ? 'gone' : 'erro'; }
  } };
}
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.gz': 'application/octet-stream', '.txt': 'text/plain' };

async function main() {
  const demo = process.argv.some((a) => a.startsWith('--demo-'));
  // O banco embutido aceita um programa por vez. Com o app aberto, mexer nele por fora poderia corromper os dados.
  if (demo && !env.DATABASE_URL && (await fetch(`http://localhost:${env.PORT ?? 3000}/api/health`).then((r) => r.ok, () => false))) throw new Error('Feche o app (Ctrl+C) antes de criar ou limpar a demonstração.');
  const secret = appSecret();
  const db = await openDb({ url: env.DATABASE_URL, dir: join(dataDir, 'banco') });
  const ran = await migrate(db, join(root, 'migrations'));
  if (ran.length) console.log('Banco atualizado:', ran.join(', '));

  if (process.argv.includes('--demo-criar')) {
    const p = await createDemo(db, secret);
    console.log('\nDemonstração criada. Entre com "Já tenho um código":');
    for (const x of p) console.log(`  ${x.name.padEnd(8)} ${x.code}`);
    return db.close();
  }
  if (process.argv.includes('--demo-limpar')) { const r = await clearDemo(db); console.log(`Demonstração removida: ${r.groups} grupo(s) e ${r.users} pessoa(s). Os grupos reais não foram tocados.`); return db.close(); }

  const publicUrl = env.PUBLIC_URL ?? env.RENDER_EXTERNAL_URL ?? '';
  const { app, reminders } = createApp({
    db, secret, https: publicUrl.startsWith('https://'), proxyHops: Number(env.PROXY_HOPS ?? (env.RENDER ? 1 : 0)), push: await pushSetup(db),
    assistant: { apiKey: env.ANTHROPIC_API_KEY, model: env.ASSISTANT_MODEL ?? 'claude-sonnet-5-6', baseUrl: env.ANTHROPIC_BASE_URL, perUserDay: Number(env.ASSISTANT_PER_USER_DAY ?? 20), perDay: Number(env.ASSISTANT_PER_DAY ?? 200), maxSearches: Number(env.ASSISTANT_MAX_SEARCHES ?? 8) },
  });

  const pub = join(root, 'dist', 'client');
  // Compartilhar do Android: quem recebe é o app no aparelho (sw.js). Se ele ainda não estiver pronto, o arquivo não é lido nem guardado aqui.
  app.post('/compartilhar', (c) => c.redirect('/comprovante', 303));
  app.get('*', (c) => {
    let p = decodeURIComponent(new URL(c.req.url).pathname);
    let f = normalize(join(pub, p));
    if (!f.startsWith(pub)) return c.notFound();
    if (!existsSync(f) || !statSync(f).isFile()) { if (extname(p)) return c.notFound(); f = join(pub, 'index.html'); p = '/index.html'; }
    c.header('Content-Type', MIME[extname(f)] ?? 'application/octet-stream');
    c.header('Cache-Control', p.startsWith('/assets/') || p.startsWith('/ocr/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    return c.body(new Uint8Array(readFileSync(f)) as any);
  });

  const port = Number(env.PORT ?? 3000);
  const server = serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => {
    console.log(`\nQuites no ar: http://localhost:${port}`);
    if (!prod) for (const l of Object.values(networkInterfaces()).flat()) if (l && l.family === 'IPv4' && !l.internal) console.log(`Outro aparelho na mesma rede: http://${l.address}:${port}`);
    console.log(`Banco: ${db.kind === 'postgres' ? 'Postgres externo' : 'embutido em ' + join(dataDir, 'banco')}`);
    console.log(`Assistente: ${env.ANTHROPIC_API_KEY ? 'ativado' : 'desativado (sem ANTHROPIC_API_KEY); simulador manual disponível'}\n`);
  });
  const job = async () => { await reminders().catch((e) => console.error('[lembretes]', e.code ?? e.name)); await purgeDeleted(db).catch((e) => console.error('[limpeza]', e.code ?? e.name)); };
  setTimeout(job, 20_000).unref(); setInterval(job, 3 * 3600_000).unref();
  const stop = () => { server.close(); db.close().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 4000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
main().catch((e) => { console.error('Não foi possível iniciar:', e.message); process.exit(1); });
