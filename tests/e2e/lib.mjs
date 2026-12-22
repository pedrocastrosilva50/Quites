import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

export const OUT = 'test-results'; mkdirSync(OUT, { recursive: true });
export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' };
export const DESK = { viewport: { width: 1280, height: 860 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' };
export const browserPath = process.env.CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
export const openBrowser = () => chromium.launch({ executablePath: browserPath, args: ['--lang=pt-BR'] });

export async function startServer(port, env = {}) {
  const dir = env.DATA_DIR ?? mkdtempSync(join(tmpdir(), 'quites-')); let log = '';
  const p = spawn(process.execPath, ['dist/server.js'], { env: { ...process.env, PORT: port, DATA_DIR: dir, ANTHROPIC_API_KEY: '', ...env }, stdio: 'pipe' });
  p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/health')).ok) return { url, dir, log: () => log, stop: () => new Promise((r) => { p.once('exit', r); p.kill('SIGTERM'); }) }; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  throw new Error('servidor não subiu: ' + log);
}

/** Servidor que IMITA o formato da API do Claude. Serve para testar o conector, não valida a IA real. */
export function fakeClaude(port, script) {
  const calls = [];
  const s = createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => { const body = JSON.parse(b); calls.push({ headers: q.headers, body }); const [status, res] = script(body, calls.length); r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(res)); }); });
  return new Promise((ok) => s.listen(port, () => ok({ calls, stop: () => new Promise((x) => s.close(x)) })));
}
export const results = [];
export async function step(id, name, fn) { const t = Date.now(); try { await fn(); results.push({ id, name, ok: true, ms: Date.now() - t }); console.log(`  ok   ${id} ${name}`); } catch (e) { results.push({ id, name, ok: false, error: String(e.message).split('\n').slice(0, 6).join('\n') }); console.log(`  FALHA ${id} ${name}\n${String(e.stack).split('\n').slice(0, 14).join('\n')}`); } }
export const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`); };
