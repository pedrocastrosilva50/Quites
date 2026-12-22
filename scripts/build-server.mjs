import { build } from 'esbuild';
await build({ entryPoints: ['server/index.ts'], outfile: 'dist/server.js', bundle: true, platform: 'node', format: 'esm', target: 'node22', packages: 'external', sourcemap: true });
console.log('Servidor compilado em dist/server.js');
