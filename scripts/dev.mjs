// Desenvolvimento: recompila cliente e servidor a cada mudança. Depois de salvar, recarregue a página.
import { spawn, spawnSync } from 'node:child_process';
if (spawnSync('npx', ['vite', 'build'], { stdio: 'inherit', shell: true }).status) process.exit(1);
spawn('npx', ['vite', 'build', '--watch'], { stdio: 'inherit', shell: true });
spawn('npx', ['esbuild', 'server/index.ts', '--bundle', '--platform=node', '--format=esm', '--packages=external', '--outfile=dist/server.js', '--watch=forever'], { stdio: 'inherit', shell: true });
setTimeout(() => spawn(process.execPath, ['--watch', 'dist/server.js'], { stdio: 'inherit' }), 2500);
