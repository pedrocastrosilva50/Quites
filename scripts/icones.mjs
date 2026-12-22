// Gera os ícones da marca: um Q cujo miolo é o sinal de igual. (Só é preciso rodar se o desenho mudar.)
import sharp from 'sharp'; import { writeFileSync } from 'node:fs';
const mark = `<g fill="none"><circle cx="256" cy="256" r="150" stroke="#fff" stroke-width="48"/><path d="M310 310 415 415" stroke="#fff" stroke-width="48"/><path d="M184 217H328M184 277H286" stroke="#35C486" stroke-width="36"/></g>`;
const svg = (rx, s = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="${rx}" fill="#000"/><g transform="translate(256 256) scale(${s}) translate(-256 -256)">${mark}</g></svg>`;
writeFileSync('public/icone.svg', svg(116));
for (const n of [192, 512]) await sharp(Buffer.from(svg(116))).resize(n, n).png().toFile(`public/icone-${n}.png`);
await sharp(Buffer.from(svg(0, .92))).resize(180, 180).png().toFile('public/icone-180.png');
await sharp(Buffer.from(svg(0, .74))).resize(512, 512).png().toFile('public/icone-mascara-512.png');
