/** Rede, dados guardados no aparelho e fila de lançamentos feitos sem internet. */
import { openDB, type IDBPDatabase } from 'idb';
import { useEffect, useSyncExternalStore } from 'react';

export class HttpError extends Error { constructor(public status: number, public code: string, message: string, public data: any = {}) { super(message); } }
export class Offline extends Error { constructor() { super('Sem conexão. Tente de novo quando a internet voltar.'); } }

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  const form = body instanceof FormData;
  try { r = await fetch('/api' + path, { method, credentials: 'same-origin', headers: { 'x-quites': '1', ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined }); }
  catch { setOnline(false); throw new Offline(); }
  setOnline(true);
  const j = await r.json().catch(() => null);
  if (!r.ok || j === null) {
    if (r.status === 401 && j?.error === 'sem_sessao') { put('me', null); }
    throw new HttpError(r.status, j?.error ?? 'interno', j?.message ?? 'O servidor não respondeu como esperado. Tente de novo.', j ?? {});
  }
  return j;
}
export const cid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

// ---------- estado compartilhado entre telas ----------
export interface Entry<T = any> { data?: T; at?: number; error?: string; status?: number; loading?: boolean; fresh?: boolean }
const mem = new Map<string, Entry>(), subs = new Set<() => void>();
const EMPTY: Entry = {};
const emit = () => subs.forEach((f) => f());
const sub = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
const set = (k: string, e: Entry) => { mem.set(k, { ...mem.get(k), ...e }); emit(); };
export const peek = <T,>(k: string) => mem.get(k)?.data as T | undefined;
export function useEntry<T = any>(k: string): Entry<T> { return useSyncExternalStore(sub, () => (mem.get(k) ?? EMPTY) as Entry<T>); }

let online = true;
function setOnline(v: boolean) { if (v !== online) { online = v; emit(); if (v) void syncNow(); } }
export const useOnline = () => useSyncExternalStore(sub, () => online);

// ---------- banco local ----------
export interface Pending {
  clientId: string; userId: string; groupId: string; body: any; photo?: Blob; createdAt: number;
  state: 'local' | 'enviando' | 'erro' | 'revisar'; message?: string; code?: string; similar?: any[];
}
let dbp: Promise<IDBPDatabase> | null = null;
const idb = () => (dbp ??= openDB('quites', 1, { upgrade(d) { d.createObjectStore('cache'); d.createObjectStore('fila', { keyPath: 'clientId' }); } }));
const safe = async <T,>(f: () => Promise<T>, d: T) => { try { return await f(); } catch { return d; } };
export async function put(k: string, data: any) { set(k, { data, at: Date.now(), error: undefined, status: undefined, fresh: true, loading: false }); await safe(async () => { await (await idb()).put('cache', { data, at: Date.now() }, k); }, undefined); }
export async function wipe() { mem.clear(); emit(); await safe(async () => { const d = await idb(); await d.clear('cache'); await d.clear('fila'); }, undefined); await refreshQueue(); }

/** Troca de pessoa no mesmo aparelho: apaga o que estava guardado, menos a fila (que é separada por pessoa). */
export async function clearCache() { mem.clear(); emit(); await safe(async () => { await (await idb()).clear('cache'); }, undefined); }

const inflight = new Map<string, Promise<void>>();
export function load(k: string, path: string): Promise<void> {
  const cur = inflight.get(k); if (cur) return cur;
  const p = (async () => {
    if (!mem.get(k)?.data) {
      set(k, { loading: true });
      const c = await safe(async () => (await idb()).get('cache', k), undefined as any);
      if (c?.data && !mem.get(k)?.fresh) set(k, { data: c.data, at: c.at });
    }
    try { await put(k, await api('GET', path)); }
    catch (e: any) { set(k, { loading: false, error: e.message, status: e.status, fresh: false, ...([403, 404, 410].includes(e.status) ? { data: undefined } : {}) });
      if ([403, 404, 410].includes(e.status)) await safe(async () => { await (await idb()).delete('cache', k); }, undefined); }
  })().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}
export function useData<T = any>(k: string, path: string): Entry<T> & { reload: () => Promise<void> } {
  const e = useEntry<T>(k);
  useEffect(() => { void load(k, path); }, [k, path]);
  return { ...e, reload: () => load(k, path) };
}
export const loadGroup = (id: string) => load('g:' + id, '/groups/' + id);
export const loadHome = () => load('home', '/home');
export const loadMe = () => load('me', '/me');
export async function afterWrite(gid?: string) { await Promise.all([gid ? loadGroup(gid) : null, loadHome()]); }

// ---------- fila ----------
let queue: Pending[] = [];
export const useQueue = (gid?: string) => { const q = useSyncExternalStore(sub, () => queue); return gid ? q.filter((x) => x.groupId === gid) : q; };
export async function refreshQueue() {
  const me = peek<any>('me')?.id;
  const all = await safe(async () => (await (await idb()).getAll('fila')) as Pending[], []);
  queue = all.filter((x) => !me || x.userId === me).sort((a, b) => a.createdAt - b.createdAt); emit();
}
export async function enqueue(p: Pending) { await (await idb()).put('fila', p); await refreshQueue(); }
export async function dequeue(id: string) { await (await idb()).delete('fila', id); await refreshQueue(); }

let syncing = false;
/** Envia a fila uma vez, mesmo com várias abas abertas. O servidor reconhece o clientId e não duplica. */
export async function syncNow() {
  if (syncing) return; syncing = true;
  const run = async () => {
    await refreshQueue();
    const me = peek<any>('me')?.id; if (!me) return;
    for (const p of queue.filter((x) => x.userId === me && (x.state === 'local' || x.state === 'enviando'))) {
      await enqueue({ ...p, state: 'enviando' });
      try {
        const body = { ...p.body };
        if (p.photo && !body.attachmentId) { body.attachmentId = await upload(p.groupId, p.photo); await enqueue({ ...p, body, state: 'enviando' }); }
        await api('POST', `/groups/${p.groupId}/expenses`, { ...body, clientId: p.clientId });
        await loadGroup(p.groupId); await dequeue(p.clientId); void loadHome();
      } catch (e: any) {
        if (e instanceof Offline || (e instanceof HttpError && (e.status >= 500 || e.status === 429 || e.status === 401))) { await enqueue({ ...p, state: 'local' }); break; }
        await enqueue({ ...p, state: e.code === 'possivel_duplicata' ? 'revisar' : 'erro', message: e.message, code: e.code, similar: e.data?.similar });
        if (e.code === 'categoria_desativada') void loadGroup(p.groupId);
      }
    }
  };
  try { if (navigator.locks) await navigator.locks.request('quites-fila', run); else await run(); } catch { /* tenta de novo no próximo ciclo */ } finally { syncing = false; }
}
export async function upload(gid: string, f: Blob): Promise<string> { const d = new FormData(); d.set('file', f, 'nota.jpg'); return (await api('POST', `/groups/${gid}/attachments`, d)).id; }

/** A cada poucos segundos pergunta só "algo mudou?" e baixa apenas o grupo que mudou. */
export function startPulse() {
  const tick = async () => {
    if (document.visibilityState !== 'visible' || !peek('me')) return;
    try {
      const p = await api('GET', '/pulse'); let changed = false;
      for (const [id, rev] of Object.entries(p.revs)) { const g = peek<any>('g:' + id); if (g && g.rev !== rev) { changed = true; void loadGroup(id); } }
      for (const [k, v] of mem) if (k.startsWith('g:') && v.data && !(k.slice(2) in p.revs)) { changed = true; void loadGroup(k.slice(2)); } // excluído por alguém
      const h = peek<any>('home'); if (changed || (h && (h.groups.length !== Object.keys(p.revs).length || h.groups.some((g: any) => g.rev !== p.revs[g.id])))) void loadHome();
      const me = peek<any>('me'); if (me && me.unread !== p.unread) { void put('me', { ...me, unread: p.unread }); }
      if (queue.some((x) => x.state === 'local')) void syncNow();
    } catch { /* sem conexão */ }
  };
  setInterval(tick, 7000); document.addEventListener('visibilitychange', tick); addEventListener('online', () => { void tick(); }); addEventListener('offline', () => setOnline(false));
}
