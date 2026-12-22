import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, CalendarDays, Check, Copy, CloudOff, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { parseBRL, centsToInput, brl } from '../shared/money.ts';
import { isDate } from '../shared/dates.ts';
import { buzz, calm, slide } from './motion.ts';

// ---------- navegação ----------
const listeners = new Set<() => void>();
let stale = false;
/** Há uma versão nova do app. Recarrega na próxima troca de tela, nunca no meio de um formulário. */
export const updateReady = () => { stale = true; if (location.pathname === '/' && !document.querySelector('dialog[open]')) location.reload(); };
export function go(to: string, replace = false) { if (to !== location.pathname + location.search) history[replace ? 'replaceState' : 'pushState'](null, '', to); if (stale && !/\/nova|\/editar/.test(to)) return location.reload(); listeners.forEach((f) => f()); scrollTo(0, 0); }
export const back = (fallback: string) => (history.length > 1 && document.referrer !== '' || depth > 0 ? history.back() : go(fallback, true));
let depth = 0;
export function usePath() {
  const [p, set] = useState(location.pathname), was = useRef(p);
  useLayoutEffect(() => { if (was.current !== p) { slide(was.current, p); was.current = p; } }, [p]);
  useEffect(() => { const f = () => { depth++; set(location.pathname); }, b = () => { depth = Math.max(0, depth - 1); set(location.pathname); }; listeners.add(f); addEventListener('popstate', b); return () => { listeners.delete(f); removeEventListener('popstate', b); }; }, []);
  return p;
}
export function Link({ to, children, className, ...r }: { to: string; children: ReactNode; className?: string; [k: string]: any }) {
  return <a href={to} className={className} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.button) return; e.preventDefault(); go(to); }} {...r}>{children}</a>;
}

// ---------- marca ----------
export const Mark = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="mark"><circle cx="32" cy="32" r="25" fill="none" stroke="currentColor" strokeWidth="8" /><path d="M41 41 58.5 58.5" stroke="currentColor" strokeWidth="8" /><path d="M20 25.5h24M20 35.5h17" stroke="var(--green)" strokeWidth="6" /></svg>);

// ---------- peças ----------
export function Btn({ kind = 'ghost', busy, children, className = '', ...r }: { kind?: 'main' | 'ink' | 'ghost' | 'text' | 'danger'; busy?: boolean; children: ReactNode; [k: string]: any }) {
  return <button type="button" {...r} className={`btn ${kind} ${className}`} disabled={busy || r.disabled} aria-busy={busy || undefined}>{busy ? <LoaderCircle className="spin" size={18} aria-hidden /> : null}{children}</button>;
}
export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string, desc?: string) => ReactNode }) {
  const id = useId(), d = hint || error ? id + 'd' : undefined;
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id, d)}{(error || hint) && <p id={d} className={error ? 'err' : 'hint'}>{error || hint}</p>}</div>;
}
export const Text = ({ label, hint, error, value, onChange, ...r }: any) => <Field label={label} hint={hint} error={error}>{(id, d) => <input id={id} aria-describedby={d} aria-invalid={!!error || undefined} value={value} onChange={(e) => onChange(e.target.value)} {...r} />}</Field>;
export const Select = ({ label, hint, value, onChange, children, ...r }: any) => <Field label={label} hint={hint}>{(id, d) => <select id={id} aria-describedby={d} value={value} onChange={(e) => onChange(e.target.value)} {...r}>{children}</select>}</Field>;

/** Campo de dinheiro: digita-se livremente; o valor em centavos vai para fora. */
export function Money({ value, onChange, label, big, bare, ...r }: { value: number | null; onChange: (c: number | null) => void; label: string; big?: boolean; bare?: boolean; [k: string]: any }) {
  const [t, set] = useState(value ? centsToInput(value) : ''), last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; set(value ? centsToInput(value) : ''); } }, [value]);
  const bad = t !== '' && parseBRL(t) === null;
  const input = (id?: string, d?: string) => <div className={`money ${big ? 'big' : ''}`}><span aria-hidden>R$</span><input id={id} aria-label={bare ? label : undefined} aria-describedby={d} aria-invalid={bad || undefined} inputMode="decimal" autoComplete="off" placeholder="0,00" value={t} size={big ? Math.max(4, t.length) : undefined}
    onChange={(e) => { const s = e.target.value.replace(/[^\d.,]/g, ''); set(s); const c = parseBRL(s); last.current = c; onChange(c); }} onBlur={() => { const c = parseBRL(t); if (c !== null) set(c ? centsToInput(c) : ''); }} {...r} /></div>;
  return bare ? input() : <Field label={label} error={bad ? 'Escreva como 1.234,56' : undefined}>{input}</Field>;
}
export function Num({ value, onChange, label, dec = 1, hint, suffix }: { value: number; onChange: (n: number) => void; label: string; dec?: number; hint?: string; suffix?: string }) {
  const s = (v: number) => (v ? v.toLocaleString('pt-BR', { maximumFractionDigits: dec }) : ''), [t, set] = useState(s(value)), last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; set(s(value)); } }, [value]);
  return <Field label={label} hint={hint}>{(id, d) => <div className="suffix"><input id={id} aria-describedby={d} inputMode="decimal" autoComplete="off" value={t} onChange={(e) => { const v = e.target.value.replace(/[^\d,.]/g, ''); set(v); const n = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v) || 0; last.current = n; onChange(n); }} />{suffix && <span aria-hidden>{suffix}</span>}</div>}</Field>;
}
const toBr = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
/** Data sempre em dd/mm/aaaa, qualquer que seja o idioma do aparelho. O calendário nativo abre no ícone. */
export function DateIn({ label, value, onChange, min, required }: { label: string; value: string; onChange: (iso: string) => void; min?: string; required?: boolean }) {
  const [t, set] = useState(toBr(value)), last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; set(toBr(value)); } }, [value]);
  const type = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 8), s = raw.length < t.length ? raw : [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/'); set(s);
    const iso = d.length === 8 ? `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}` : '', ok = isDate(iso); if (ok || !d) { last.current = ok ? iso : ''; onChange(ok ? iso : ''); }
  };
  const bad = (t.length === 10 && toBr(value) !== t) || (!!min && !!value && value < min);
  return <Field label={label} error={bad ? (min && value < min ? 'Antes do início' : 'Data inválida') : undefined}>{(id, d) => <div className="date"><input id={id} aria-describedby={d} aria-invalid={bad || undefined} inputMode="numeric" placeholder="dd/mm/aaaa" autoComplete="off" value={t} required={required} onChange={(e) => type(e.target.value)} onBlur={() => { if (t && t.length < 10) set(toBr(value)); }} /><span className="cal"><CalendarDays size={19} aria-hidden /><input type="date" aria-label={`Abrir calendário: ${label}`} value={value} min={min} onClick={(e) => { try { (e.target as HTMLInputElement).showPicker(); } catch { /* o navegador abre sozinho */ } }} onChange={(e) => { if (e.target.value) onChange(e.target.value); }} /></span></div>}</Field>;
}
export const Chip = ({ on, children, ...r }: { on: boolean; children: ReactNode; [k: string]: any }) => <button type="button" className="chip" aria-pressed={on} {...r}>{on && <Check size={15} aria-hidden />}{children}</button>;
export const Switch = ({ label, hint, on, onChange, disabled }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => {
  const id = useId();
  return <div className="switch"><div><span id={id}>{label}</span>{hint && <small id={id + 'h'}>{hint}</small>}</div><button type="button" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={hint ? id + 'h' : undefined} disabled={disabled} onClick={() => onChange(!on)}><i><Check size={13} aria-hidden /></i></button></div>;
};
/** Fileira de opções que rola para o lado: a escolhida nunca fica cortada. */
export function Seg({ children, as: T = 'div', cur, ...r }: { children: ReactNode; as?: 'div' | 'nav'; cur: string; [k: string]: any }) {
  const ref = useRef<any>(null);
  useEffect(() => { const b = ref.current, a = b?.querySelector('[aria-pressed=true],[aria-current=page]'); if (a) b.scrollLeft = a.offsetLeft - (b.clientWidth - a.offsetWidth) / 2; }, [cur]);
  return <T ref={ref} className="seg" {...r}>{children}</T>;
}
export const Avatar = ({ name, size = 36 }: { name: string; size?: number }) => <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>{name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>;
export const Note = ({ kind = 'info', children, action }: { kind?: 'info' | 'warn' | 'ok' | 'off'; children: ReactNode; action?: ReactNode }) => {
  const I = { info: Info, warn: TriangleAlert, ok: Check, off: CloudOff }[kind];
  return <div className={`note ${kind}`} role={kind === 'warn' ? 'alert' : 'status'}><I size={18} aria-hidden /><div>{children}</div>{action}</div>;
};
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><b>{title}</b>{children && <p>{children}</p>}{action}</div>;
export const Skeleton = ({ n = 4 }: { n?: number }) => <div className="skel" role="status" aria-label="Carregando">{Array.from({ length: n }, (_, i) => <i key={i} />)}</div>;
export const Head = ({ title, fallback = '/', children }: { title: string; fallback?: string; children?: ReactNode }) => <header className="head"><button className="icon" aria-label="Voltar" onClick={() => back(fallback)}><ArrowLeft size={22} aria-hidden /></button><h1>{title}</h1>{children}</header>;
export const Section = ({ title, action, children, id }: { title: string; action?: ReactNode; children: ReactNode; id?: string }) => <section className="sec" id={id}><div className="sec-h"><h2>{title}</h2>{action}</div>{children}</section>;

/** Painel que sobe no celular e centraliza no computador. Usa <dialog>, então foco e Esc já funcionam. */
export function Sheet({ title, onClose, children, foot }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), leaving = useRef(false);
  const close = () => { if (leaving.current) return; if (calm()) return onClose(); leaving.current = true; ref.current?.classList.add('sai'); setTimeout(() => { leaving.current = false; ref.current?.classList.remove('sai'); onClose(); }, 110); };
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); document.documentElement.classList.add('lock'); return () => { document.documentElement.classList.remove('lock'); }; }, []);
  return <dialog ref={ref} className="sheet" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => { if (e.target === ref.current) close(); }}>
    <div className="sheet-in"><div className="sheet-h"><h2 id={id}>{title}</h2><button className="icon" aria-label="Fechar" onClick={close}><X size={22} aria-hidden /></button></div><div className="sheet-b">{children}</div>{foot && <div className="sheet-f">{foot}</div>}</div></dialog>;
}
let toastFn: (s: string) => void = () => {};
export const toast = (s: string) => toastFn(s);
export function Toasts() { const [t, set] = useState(''); useEffect(() => { let h: any; toastFn = (s) => { buzz(); set(s); clearTimeout(h); h = setTimeout(() => set(''), 4000); }; }, []); return <div className="toast" role="status" aria-live="polite">{t && <span key={t}>{t}</span>}</div>; }
export async function copy(s: string, ok = 'Copiado') {
  try { await navigator.clipboard.writeText(s); } catch { const a = document.createElement('textarea'); a.value = s; (document.querySelector('dialog[open]') ?? document.body).append(a); a.select(); document.execCommand('copy'); a.remove(); }
  toast(ok);
}
export const CopyBtn = ({ text, children, ok }: { text: string; children: ReactNode; ok?: string }) => <Btn onClick={() => copy(text, ok)}><Copy size={17} aria-hidden />{children}</Btn>;
/** Executa uma ação, mostra ocupado e devolve o erro em texto. */
export function useAct() {
  const [busy, setB] = useState(false), [error, setE] = useState<any>(null), lock = useRef(false);
  const run = async (f: () => Promise<any>) => { if (lock.current) return; lock.current = true; setB(true); setE(null); try { return await f(); } catch (e: any) { setE(e); } finally { lock.current = false; setB(false); } };
  return { busy, error, run, clear: () => setE(null), msg: error && <Note kind="warn">{error.message}</Note> };
}
export { brl };

/** Barras horizontais com o previsto marcado. Todo valor também aparece escrito. */
export function Bars({ rows, caption, plan }: { rows: { key: string; label: string; value: number; plan?: number; note?: string }[]; caption: string; plan?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.plan ?? 0)));
  return <figure className="bars"><figcaption className="sr">{caption}</figcaption>
    {plan && <div className="legend" aria-hidden><span><i className="k-real" />Realizado</span><span><i className="k-plan" />Previsto</span></div>}
    <ul>{rows.map((r) => <li key={r.key} title={`${r.label}: ${brl(r.value)}${r.plan ? `, previsto ${brl(r.plan)}` : ''}`}>
      <div className="bar-t"><span>{r.label}</span><b>{brl(r.value)}</b></div>
      <div className="track" aria-hidden><i style={{ width: `${(r.value / max) * 100}%` }} />{r.plan ? <u style={{ left: `${(r.plan / max) * 100}%` }} /> : null}</div>
      {r.note && <small>{r.note}</small>}</li>)}</ul></figure>;
}
