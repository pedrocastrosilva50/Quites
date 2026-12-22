/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { cpSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const OUT = 'dist/client';
/** Copia o leitor de notas (roda no aparelho) e escreve a lista de arquivos que o app guarda para abrir sem internet. */
function pwa(): Plugin {
  return { name: 'quites-pwa', apply: 'build', closeBundle() {
    mkdirSync(`${OUT}/ocr`, { recursive: true });
    cpSync('node_modules/tesseract.js/dist/worker.min.js', `${OUT}/ocr/worker.min.js`);
    for (const f of readdirSync('node_modules/tesseract.js-core')) if (/lstm\.wasm\.js$/.test(f)) cpSync(`node_modules/tesseract.js-core/${f}`, `${OUT}/ocr/${f}`);
    cpSync('node_modules/@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz', `${OUT}/ocr/por.traineddata.gz`);
    const files: string[] = [], walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (f !== 'ocr') walk(p); } else if (!/sw\.js$|\.map$/.test(f)) files.push('/' + p.slice(OUT.length + 1).replaceAll('\\', '/')); } };
    walk(OUT);
    const v = createHash('sha256').update(files.map((f) => readFileSync(OUT + f)).reduce((a, b) => Buffer.concat([a, b]), Buffer.alloc(0))).digest('hex').slice(0, 12);
    writeFileSync(`${OUT}/sw.js`, readFileSync('src/sw.js', 'utf8').replace('__VERSAO__', v).replace('__ARQUIVOS__', JSON.stringify(files)));
  } };
}
export default defineConfig({
  plugins: [react(), pwa()],
  build: { outDir: OUT, emptyOutDir: true, target: 'es2022' },
  test: { include: ['tests/*.test.ts'], testTimeout: 60000, hookTimeout: 60000 },
});
