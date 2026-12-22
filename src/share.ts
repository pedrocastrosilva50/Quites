/** Comprovante que chegou pelo botão "compartilhar" de outro app (Android). O arquivo espera no aparelho até ser enviado. */
const BOX = 'quites-recebido', KEY = '/recebido';
export async function received(): Promise<File | null> { try { const r = await (await caches.open(BOX)).match(KEY); if (!r) return null; const b = await r.blob(); return new File([b], decodeURIComponent(r.headers.get('x-nome') ?? 'comprovante'), { type: b.type }); } catch { return null; } }
export const clearReceived = async () => { try { await caches.delete(BOX); } catch { /* nada guardado */ } };
