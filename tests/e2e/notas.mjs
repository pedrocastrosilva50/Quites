// Notas fictícias desenhadas na hora: uma legível com subtotal e desconto, uma ambígua e uma ilegível.
import sharp from 'sharp';
const draw = (lines, extra = '') => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${lines.length * 52 + 110}"><rect width="100%" height="100%" fill="#fbfaf6"/>${lines.map((l, i) => `<text x="50" y="${84 + i * 52}" font-family="DejaVu Sans Mono, Liberation Mono, monospace" font-size="31" fill="#222" xml:space="preserve">${l}</text>`).join('')}${extra}</svg>`);
const pad = (a, b) => a + ' '.repeat(Math.max(1, 34 - a.length - b.length)) + b;
export const boa = () => sharp(draw(['SUPERMERCADO EXEMPLO LTDA', 'NOTA FICTICIA PARA TESTE', '', pad('ARROZ 5KG', '32,90'), pad('CARNE BOVINA KG', '64,50'), pad('CARVAO 4KG', '15,00'), '', pad('SUBTOTAL R$', '112,40'), pad('DESCONTO R$', '12,40'), pad('TOTAL A PAGAR R$', '100,00'), pad('DINHEIRO', '120,00'), pad('TROCO', '20,00')])).rotate(0.6, { background: '#fbfaf6' }).jpeg({ quality: 82 }).toBuffer();
export const ambigua = () => sharp(draw(['RESTAURANTE EXEMPLO', 'MESA 12', '', pad('SUBTOTAL', '250,00'), pad('DESCONTO', '15,00'), pad('TOTAL', '262,50')])).jpeg({ quality: 82 }).toBuffer();
export const ilegivel = () => sharp({ create: { width: 700, height: 900, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 45 } } }).blur(6).jpeg().toBuffer();
export const comprovante = (t) => sharp(draw(['COMPROVANTE FICTICIO', t])).png().toBuffer();
