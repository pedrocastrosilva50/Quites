/** Leitura da nota no próprio aparelho (Tesseract). A imagem não vai para nenhum serviço externo. */
import { parseReceipt, type ReceiptResult } from '../shared/receipt.ts';
export async function shrink(f: Blob, max = 1800): Promise<Blob> {
  if (f.type === 'application/pdf') return f;
  const b = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => { throw new Error('Não consegui abrir esta imagem. Tente JPG ou PNG.'); });
  const k = Math.min(1, max / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height);
  return new Promise((r, j) => c.toBlob((o) => (o ? r(o) : j(new Error('Falha ao preparar a imagem.'))), 'image/jpeg', 0.85)); // também remove local e dados da câmera
}
async function gray(f: Blob) {
  const b = await createImageBitmap(f), k = Math.max(1, Math.min(2.5, 1500 / b.width)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k;
  const x = c.getContext('2d')!; x.filter = 'grayscale(1) contrast(1.25)'; x.drawImage(b, 0, 0, c.width, c.height); return c;
}
export async function readReceipt(f: Blob, onProgress: (p: number) => void): Promise<ReceiptResult> {
  const { createWorker } = await import('tesseract.js');
  const w = await createWorker('por', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', workerBlobURL: false, gzip: true, cacheMethod: 'none', logger: (m: any) => m.status === 'recognizing text' && onProgress(m.progress) });
  try { const { data } = await w.recognize(await gray(f)); return parseReceipt(data.text, data.confidence); } finally { await w.terminate(); }
}
