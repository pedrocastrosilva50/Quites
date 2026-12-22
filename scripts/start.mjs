// Compila só quando precisa e sobe o servidor. É o que "npm start" roda.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
if (Number(process.versions.node.split('.')[0]) < 22) { console.error('Instale o Node.js 22 ou mais novo: https://nodejs.org'); process.exit(1); }
if (existsSync('.env')) process.loadEnvFile('.env');
if (!existsSync('dist/server.js') || !existsSync('dist/client/index.html')) {
  console.log('Primeira execução: preparando o app...');
  const r = spawnSync(process.execPath, [process.env.npm_execpath ?? 'npm', 'run', 'build'], { stdio: 'inherit' });
  if (r.status) process.exit(r.status ?? 1);
}
await import('../dist/server.js');
