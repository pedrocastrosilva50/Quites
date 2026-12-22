import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronDown, FileImage, Plus, Trash2, X } from 'lucide-react';
import { afterWrite, api, cid, dequeue, enqueue, loadGroup, Offline, syncNow, upload, useQueue } from './data.ts';
import { Avatar, brl, Btn, Chip, DateIn, go, Head, Money, Note, Section, Seg, Select, Sheet, Text, toast, useAct } from './ui.tsx';
import { actives, catIcon, nameOf, takePrefill, who, type G, type Member } from './group.ts';
import { computeSplit, MODE_LABEL, unionIds, type SplitInput, type SplitMode } from '../shared/split.ts';
import { ROUNDING_RULE } from '../shared/money.ts';
import { br, brTime, isoToday } from '../shared/dates.ts';
import { readReceipt, shrink } from './ocr.ts';
import type { ReceiptResult } from '../shared/receipt.ts';

type Item = { name: string; cents: number | null; ids: string[] };
/** Escolha de quem participa e como. Os subgrupos só marcam pessoas; cada uma entra uma vez. */
export function SplitEditor({ g, me, total, members, value, onChange }: { g: G; me: string; total: number; members: Member[]; value: SplitInput; onChange: (s: SplitInput) => void }) {
  const ids = members.map((m) => m.id), [subs, setSubs] = useState<string[]>([]);
  const sel: string[] = value.mode === 'igual' ? value.ids : value.mode === 'valores' ? Object.keys(value.values) : value.mode === 'porcentagem' ? Object.keys(value.bps) : value.mode === 'noites' ? Object.keys(value.nights) : ids;
  const build = (mode: SplitMode, s: string[]): SplitInput => {
    const map = <T,>(f: (id: string, i: number) => T) => Object.fromEntries(s.map((id, i) => [id, f(id, i)]));
    if (mode === 'igual') return { mode, ids: s };
    if (mode === 'valores') { const r = total > 0 && s.length ? computeSplit(total, { mode: 'igual', ids: s }, ids) : null; return { mode, values: value.mode === 'valores' ? map((id) => value.values[id] ?? 0) : map((id) => (r?.ok ? r.shares.find((x) => x.userId === id)?.cents ?? 0 : 0)) }; }
    if (mode === 'porcentagem') return { mode, bps: value.mode === 'porcentagem' ? map((id) => value.bps[id] ?? 0) : map((_, i) => Math.floor(10000 / s.length) + (i < 10000 % s.length ? 1 : 0)) };
    if (mode === 'noites') return { mode, nights: value.mode === 'noites' ? map((id) => value.nights[id] ?? 1) : map(() => 1) };
    return value.mode === 'consumo' ? value : { mode: 'consumo', items: [{ name: '', cents: null as any, ids: [] }], proporcional: false };
  };
  const setSel = (s: string[]) => onChange(build(value.mode, ids.filter((x) => s.includes(x))));
  const res = computeSplit(total || 0, value, ids), share = (id: string) => (res.ok ? res.shares.find((s) => s.userId === id)?.cents ?? 0 : null);
  const items = value.mode === 'consumo' ? (value.items as Item[]) : [], setItems = (x: Item[]) => onChange({ ...(value as any), items: x });
  return <div className="stack">
    <Seg cur={value.mode} role="group" aria-label="Como dividir">{(Object.keys(MODE_LABEL) as SplitMode[]).map((m) => <button type="button" key={m} aria-pressed={value.mode === m} onClick={() => onChange(build(m, sel.length ? sel : ids))}>{MODE_LABEL[m]}</button>)}</Seg>
    {value.mode !== 'consumo' && <><div className="wrap" role="group" aria-label="Marcar pessoas"><Chip on={sel.length === ids.length && !subs.length} onClick={() => { setSubs([]); setSel(ids); }}>Todos</Chip>
      {g.subgroups.map((s: any) => <Chip key={s.id} on={subs.includes(s.id)} onClick={() => { const n = subs.includes(s.id) ? subs.filter((x) => x !== s.id) : [...subs, s.id]; setSubs(n); setSel(n.length ? unionIds(...g.subgroups.filter((x: any) => n.includes(x.id)).map((x: any) => x.memberIds)) : ids); }}>{s.name}</Chip>)}</div>
      <div>{members.map((m) => { const on = sel.includes(m.id), v = value as any; return <div className="person" key={m.id}><label><input type="checkbox" checked={on} onChange={() => setSel(on ? sel.filter((x) => x !== m.id) : [...sel, m.id])} /><Avatar name={m.name} size={32} /><span>{m.id === me ? `${m.name} (você)` : m.name}</span></label>
        {!on ? <span className="mute">Fora</span> : value.mode === 'valores' ? <Money bare label={`Valor de ${m.name}`} value={v.values[m.id]} onChange={(c) => onChange({ mode: 'valores', values: { ...v.values, [m.id]: c ?? 0 } })} />
          : value.mode === 'porcentagem' ? <PctIn label={`Porcentagem de ${m.name}`} v={v.bps[m.id]} on={(n) => onChange({ mode: 'porcentagem', bps: { ...v.bps, [m.id]: n } })} share={share(m.id)} />
            : value.mode === 'noites' ? <PctIn nights label={`Noites de ${m.name}`} v={v.nights[m.id]} on={(n) => onChange({ mode: 'noites', nights: { ...v.nights, [m.id]: n } })} share={share(m.id)} /> : <span data-testid={'cota-' + m.name}>{share(m.id) === null ? '' : brl(share(m.id)!)}</span>}</div>; })}</div></>}
    {value.mode === 'consumo' && <div className="stack">{items.map((it, i) => <div className="box" key={i}><div className="row"><input aria-label={`Nome do item ${i + 1}`} placeholder="Item" value={it.name} maxLength={60} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /><div style={{ width: 150, flex: 'none' }}><Money bare label={`Valor do item ${i + 1}`} value={it.cents} onChange={(c) => setItems(items.map((x, j) => (j === i ? { ...x, cents: c as any } : x)))} /></div><button type="button" className="icon" aria-label={`Remover item ${i + 1}`} onClick={() => setItems(items.filter((_, j) => j !== i))}><Trash2 size={19} aria-hidden /></button></div>
      <div className="wrap" role="group" aria-label={`Quem consumiu o item ${i + 1}`}>{members.map((m) => <Chip key={m.id} on={it.ids.includes(m.id)} onClick={() => setItems(items.map((x, j) => (j === i ? { ...x, ids: x.ids.includes(m.id) ? x.ids.filter((y) => y !== m.id) : [...x.ids, m.id] } : x)))}>{m.name}</Chip>)}</div></div>)}
      <Btn onClick={() => setItems([...items, { name: '', cents: null, ids: [] }])}><Plus size={18} aria-hidden />Adicionar item</Btn>
      <label className="row"><input type="checkbox" checked={!!(value as any).proporcional} onChange={(e) => onChange({ ...(value as any), proporcional: e.target.checked })} /><span>Dividir taxa de serviço e diferença na proporção do consumo</span></label>
      {res.ok && <dl className="kv">{res.shares.map((s) => <div key={s.userId}><dt>{nameOf(g, s.userId)}</dt><dd>{brl(s.cents)}</dd></div>)}</dl>}</div>}
    {value.mode === 'noites' && res.ok && <p className="hint">{brl(total)} dividido por {Object.values((value as any).nights).reduce((a: any, b: any) => a + b, 0) as number} pessoas-noite, multiplicado pelas noites de cada um. O dia da saída não conta.</p>}
    {total > 0 && !res.ok && <Note kind="warn">{res.error}</Note>}
    {res.ok && new Set(res.shares.map((s) => s.cents)).size > 1 && value.mode !== 'valores' && value.mode !== 'noites' && <p className="hint">{ROUNDING_RULE}</p>}
  </div>;
}
function PctIn({ v, on, label, share, nights }: { v: number; on: (n: number) => void; label: string; share: number | null; nights?: boolean }) {
  const k = nights ? 1 : 100, s = (n: number) => (n / k).toLocaleString('pt-BR', { maximumFractionDigits: 2 }), [t, set] = useState(s(v)), last = useRef(v);
  useEffect(() => { if (v !== last.current) { last.current = v; set(s(v)); } }, [v]);
  return <div className="right"><div className="suffix"><input aria-label={label} inputMode="decimal" value={t} onChange={(e) => { const x = e.target.value.replace(nights ? /\D/g : /[^\d,]/g, ''); set(x); const n = Math.round(Number(x.replace(',', '.')) * k) || 0; last.current = n; on(n); }} /><span aria-hidden>{nights ? 'noites' : '%'}</span></div>{share !== null && <small>{brl(share)}</small>}</div>;
}

export function ExpenseForm({ g, me, edit }: { g: G; me: string; edit?: any }) {
  const fila = new URLSearchParams(location.search).get('fila'), queue = useQueue(g.id), pend = fila ? queue.find((q) => q.clientId === fila) : undefined;
  const pre = useMemo(() => takePrefill() ?? {}, []), init = edit ?? pend?.body ?? pre;
  const members: Member[] = g.members.filter((m: Member) => m.active || edit?.shares.some((s: any) => s.userId === m.id) || edit?.payerId === m.id);
  const cats = g.categories.filter((c: any) => c.active || c.id === edit?.categoryId);
  const [cents, setCents] = useState<number | null>(init.cents ?? null), [desc, setDesc] = useState(init.description ?? ''), [payer, setPayer] = useState(init.payerId ?? me), [date, setDate] = useState(init.date ?? isoToday()), [cat, setCat] = useState(cats.some((c: any) => c.id === init.categoryId) ? init.categoryId : ''), [refund, setRefund] = useState(init.kind === 'reembolso');
  const [chosen, setSplit] = useState<SplitInput | null>(init.split ?? null), split: SplitInput = chosen ?? { mode: 'igual', ids: actives(g).map((m) => m.id) } /* sem escolha manual, 'todos' acompanha quem entra */, [open, setOpen] = useState(!!init.split && (init.split.mode !== 'igual' || !!pre.split));
  const [photo, setPhoto] = useState<Blob | null>(pend?.photo ?? null), [att, setAtt] = useState<string | null>(init.attachmentId ?? null), [ocr, setOcr] = useState<{ p?: number; r?: ReceiptResult; busy?: boolean; fail?: string } | null>(null), [dup, setDup] = useState<any[] | null>(pend?.similar ?? null), [stale, setStale] = useState<any>(null), [ver, setVer] = useState(edit?.version), a = useAct(), opId = useRef(pend?.clientId ?? cid());
  useEffect(() => { void loadGroup(g.id); }, []); // confere se alguém entrou ou se uma categoria mudou
  const url = useMemo(() => (photo ? URL.createObjectURL(photo) : att ? '/api/attachments/' + att : null), [photo, att]);
  const res = computeSplit(cents ?? 0, split, members.map((m) => m.id)), home = '/g/' + g.id;

  const pickPhoto = async (f?: File) => {
    if (!f) return; setOcr({ busy: true, p: 0 });
    try {
      const small = await shrink(f); setPhoto(small); setAtt(null);
      const r = await readReceipt(small, (p) => setOcr({ busy: true, p }));
      setOcr({ r }); if (r.total && !cents) setCents(r.total);
      const c = cats.find((x: any) => x.slug === r.category); if (c && !cat) setCat(c.id);
    } catch (e: any) { setOcr({ fail: e.message?.startsWith('Não consegui') ? e.message : 'A leitura não funcionou agora. Preencha o valor à mão; a foto continua anexada.' }); }
  };
  const save = (confirmDuplicate = false, version = ver) => a.run(async () => {
    if (!cents) throw new Error('Informe o valor da despesa.');
    if (!desc.trim()) throw new Error('Diga o que foi a despesa.');
    if (!cat) throw new Error('Escolha uma categoria.');
    if (!res.ok) throw new Error(res.error);
    const body: any = { kind: refund ? 'reembolso' : 'despesa', payerId: payer, description: desc, cents, date, categoryId: cat, split, attachmentId: att, source: init.source ?? null, confirmDuplicate };
    try {
      if (photo && !att) { body.attachmentId = await upload(g.id, photo); setAtt(body.attachmentId); }
      if (edit) await api('PUT', `/groups/${g.id}/expenses/${edit.id}`, { ...body, version });
      else await api('POST', `/groups/${g.id}/expenses`, { ...body, clientId: opId.current });
      if (pend) await dequeue(pend.clientId);
      await afterWrite(g.id); toast(edit ? 'Alterações salvas' : 'Despesa lançada'); go(edit ? `${home}/d/${edit.id}` : home, true);
    } catch (e: any) {
      if (e.code === 'possivel_duplicata') return setDup(e.data.similar);
      if (e.code === 'versao') { await loadGroup(g.id); return setStale(e.data.version); }
      if (e.code === 'categoria_desativada') { await loadGroup(g.id); setCat(''); }
      if (e instanceof Offline && !edit) {
        await enqueue({ clientId: opId.current, userId: me, groupId: g.id, body, photo: photo ?? undefined, createdAt: pend?.createdAt ?? Date.now(), state: 'local' });
        toast('Sem internet. Salvo neste aparelho e será enviado depois.'); return go(home, true);
      }
      throw e;
    }
  });
  const nIn = res.ok ? res.shares.length : 0, all = split.mode === 'igual' && split.ids.length === members.length;
  return <main id="conteudo" tabIndex={-1}><Head title={edit ? 'Editar despesa' : pend ? 'Revisar lançamento' : refund ? 'Novo reembolso' : 'Nova despesa'} fallback={home} />
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
      {pend?.message && <Note kind="warn">{pend.message}</Note>}{init.hint && <Note>{init.hint}</Note>}
      <Money big bare label="Valor" value={cents} onChange={setCents} autoFocus={!init.cents} />
      <Text label="Descrição" value={desc} onChange={setDesc} placeholder={refund ? 'O que foi devolvido?' : 'Mercado, gasolina, jantar'} maxLength={80} autoComplete="off" />
      <div className="stack-s"><span className="lab" id="lc">Categoria</span><div className="wrap" role="group" aria-labelledby="lc">{cats.map((c: any) => { const I = catIcon(c.slug); return <button type="button" key={c.id} className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}><I size={17} aria-hidden />{c.name}</button>; })}</div></div>
      <div className="grid2"><Select label={refund ? 'Quem recebeu' : 'Quem pagou'} value={payer} onChange={setPayer}>{members.map((m) => <option key={m.id} value={m.id}>{m.id === me ? 'Você' : m.name}</option>)}</Select><DateIn label="Data" value={date} onChange={setDate} required /></div>
      <div className="box"><span className="lab">Nota fiscal (opcional)</span>{!url ? <div className="grid2"><label className="btn ghost" style={{ cursor: 'pointer' }}><Camera size={19} aria-hidden />Tirar foto<input type="file" accept="image/*" capture="environment" className="sr" onChange={(e) => pickPhoto(e.target.files?.[0])} /></label><label className="btn ghost" style={{ cursor: 'pointer' }}><FileImage size={19} aria-hidden />Galeria<input type="file" accept="image/*" className="sr" data-testid="galeria" onChange={(e) => pickPhoto(e.target.files?.[0])} /></label></div>
        : <><img className="photo" src={url} alt="Nota fiscal anexada" /><Btn kind="text" onClick={() => { setPhoto(null); setAtt(null); setOcr(null); }}><X size={17} aria-hidden />Remover foto</Btn></>}
        {ocr?.busy && <p role="status">Lendo a nota... {Math.round((ocr.p ?? 0) * 100)}%</p>}{ocr?.fail && <Note kind="warn">{ocr.fail}</Note>}
        {ocr?.r && <div data-testid="leitura"><Note kind={ocr.r.confidence === 'alta' ? 'ok' : 'warn'}><b>{ocr.r.confidence === 'alta' ? `Total lido: ${brl(ocr.r.total!)}` : ocr.r.confidence === 'duvida' ? 'Confira o valor' : 'Leitura sem resultado'}</b><br />{ocr.r.reason}{cat && ocr.r.category && ` Categoria sugerida: ${cats.find((c: any) => c.slug === ocr.r!.category)?.name ?? 'nenhuma ativa no grupo'}.`}</Note>
          {ocr.r.candidates.length > 1 && <div className="wrap" style={{ marginTop: 10 }} role="group" aria-label="Valores encontrados na nota">{ocr.r.candidates.map((c) => <Chip key={c.cents} on={cents === c.cents} onClick={() => setCents(c.cents)}>{c.label}: {brl(c.cents)}</Chip>)}</div>}</div>}</div>
      <details open={open} onToggle={(e) => setOpen((e.target as any).open)}><summary><span style={{ flex: 1 }}>Divisão<small style={{ display: 'block', fontWeight: 450 }}>{all ? `Partes iguais entre todos (${members.length})` : `${MODE_LABEL[split.mode]}${nIn ? `, ${nIn} ${nIn === 1 ? 'pessoa' : 'pessoas'}` : ''}`}{all && res.ok ? `, ${[...new Set(res.shares.map((x) => x.cents))].sort((x, y) => x - y).map(brl).join(' ou ')} cada` : ''}</small></span><ChevronDown size={20} aria-hidden /></summary><SplitEditor g={g} me={me} total={cents ?? 0} members={members} value={split} onChange={setSplit} /></details>
      {!edit && !init.source && <label className="row"><input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} /><span>É um reembolso<small style={{ display: 'block' }}>Dinheiro que voltou de uma compra ou reserva</small></span></label>}
      <div className="save">{!(open && !res.ok && a.error?.message === res.error) && a.msg}<Btn kind="main" type="submit" busy={a.busy} disabled={ocr?.busy}>{edit ? 'Salvar alterações' : refund ? 'Lançar reembolso' : 'Lançar despesa'}</Btn>{pend && <Btn kind="text" onClick={async () => { await dequeue(pend.clientId); go(home, true); }}>Descartar este lançamento</Btn>}</div>
    </form>
    {dup && <Sheet title="Parece repetida" onClose={() => setDup(null)} foot={<><Btn kind="main" busy={a.busy} onClick={() => { setDup(null); void save(true); }}>É outra despesa, lançar</Btn><Btn onClick={() => setDup(null)}>Voltar e conferir</Btn></>}><p>Já existe {dup.length === 1 ? 'uma despesa parecida' : 'mais de uma despesa parecida'} neste grupo.</p>{dup.map((d) => <div className="box" key={d.id}><div className="row"><b className="grow">{d.description}</b><b>{brl(d.cents)}</b></div><small>{br(d.date)}, pago por {who(g, d.payerId, me)}. Em comum: {d.why.join(', ')}.</small></div>)}</Sheet>}
    {stale && edit && (() => { const n = g.expenses.find((e: any) => e.id === edit.id); return <Sheet title="Alguém mudou esta despesa" onClose={() => setStale(null)} foot={<><Btn kind="ink" onClick={() => go(`${home}/d/${edit.id}`, true)}>Ficar com a versão atual</Btn><Btn onClick={() => { setVer(stale); setStale(null); void save(false, stale); }}>Salvar a minha por cima</Btn></>}><p>Nada foi sobrescrito. Compare antes de decidir.</p><dl className="kv"><div><dt>Versão atual</dt><dd>{n?.description}, {brl(n?.cents ?? 0)}</dd></div><div><dt>A sua</dt><dd>{desc}, {brl(cents ?? 0)}</dd></div></dl></Sheet>; })()}
  </main>;
}

export function ExpenseView({ g, me, id }: { g: G; me: string; id: string }) {
  const e = g.expenses.find((x: any) => x.id === id), [ask, setAsk] = useState(false), a = useAct();
  if (!e) return <main id="conteudo" tabIndex={-1}><Head title="Despesa" fallback={'/g/' + g.id} /><Note kind="warn">Esta despesa não está disponível para você.</Note></main>;
  const cat = g.categories.find((c: any) => c.id === e.categoryId), can = e.status === 'ativa' && g.active && g.status !== 'quitado' && (g.myRole === 'admin' || (e.createdBy === me && g.canEditOwn)), ref = e.kind === 'reembolso';
  return <main id="conteudo" tabIndex={-1}><Head title={ref ? 'Reembolso' : 'Despesa'} fallback={'/g/' + g.id} />
    <p className={'big ' + (e.status === 'cancelada' ? 'off' : '')}>{brl(e.cents)}</p><h2 style={{ marginTop: 6 }}>{e.description}</h2>{e.status === 'cancelada' && <span className="tag warn">Cancelada. Não entra nas contas.</span>}
    <dl className="kv" style={{ marginTop: 16 }}><div><dt>{ref ? 'Recebido por' : 'Pago por'}</dt><dd>{who(g, e.payerId, me)}</dd></div><div><dt>Data</dt><dd>{br(e.date)}</dd></div><div><dt>Categoria</dt><dd>{cat?.name}{cat && !cat.active ? ' (desativada)' : ''}</dd></div><div><dt>Cadastrada por</dt><dd>{who(g, e.createdBy, me)}, {brTime(e.createdAt)}</dd></div>{e.version > 1 && <div><dt>Última mudança</dt><dd>{brTime(e.updatedAt)}</dd></div>}</dl>
    <Section title="Cotas"><p className="mute">{MODE_LABEL[e.split.mode as SplitMode]}</p><dl className="kv">{e.shares.map((s: any) => <div key={s.userId}><dt style={{ color: 'inherit' }}>{who(g, s.userId, me)}{s.userId === e.payerId && !ref ? ' (não gera dívida)' : ''}</dt><dd>{brl(s.cents)}</dd></div>)}<div><dt>Soma</dt><dd>{brl(e.shares.reduce((x: number, s: any) => x + s.cents, 0))}</dd></div></dl>
      {e.split.mode === 'consumo' && <details><summary>Itens <ChevronDown size={18} aria-hidden /></summary><dl className="kv">{e.split.items.map((i: any, k: number) => <div key={k}><dt>{i.name || 'Item'}<br /><small>{i.ids.map((x: string) => nameOf(g, x)).join(', ')}</small></dt><dd>{brl(i.cents)}</dd></div>)}</dl></details>}</Section>
    {e.attachmentId && <Section title="Nota"><a href={'/api/attachments/' + e.attachmentId} target="_blank" rel="noopener"><img className="photo" src={'/api/attachments/' + e.attachmentId} alt="Nota fiscal desta despesa" /></a></Section>}
    {can && <div className="grid2" style={{ marginTop: 28 }}><Btn kind="ink" onClick={() => go(`/g/${g.id}/d/${e.id}/editar`)}>Editar</Btn><Btn kind="danger" onClick={() => setAsk(true)}>Cancelar despesa</Btn></div>}
    {ask && <Sheet title="Cancelar esta despesa?" onClose={() => setAsk(false)} foot={<Btn kind="danger" busy={a.busy} onClick={() => a.run(async () => { await api('POST', `/groups/${g.id}/expenses/${e.id}/cancel`, { version: e.version }); await afterWrite(g.id); setAsk(false); toast('Despesa cancelada'); })}>Cancelar despesa</Btn>}><p>As cotas saem das contas e o registro continua no histórico. Se alguém já pagou, o valor vira uma devolução.</p>{a.msg}</Sheet>}
  </main>;
}

/** Lançamentos feitos sem internet, com a situação de cada um. */
export function PendingList({ gid }: { gid: string }) {
  const q = useQueue(gid); if (!q.length) return null;
  const L = { local: 'Salvo neste aparelho', enviando: 'Enviando', erro: 'Precisa de correção', revisar: 'Parece repetida' };
  return <Section title="Ainda não enviados" action={q.some((x) => x.state === 'local') && <Btn kind="text" onClick={() => syncNow()}>Enviar agora</Btn>}><div className="list" data-testid="pendentes">{q.map((x) => <button key={x.clientId} className="item" onClick={() => x.state !== 'enviando' && go(`/g/${gid}/nova?fila=${x.clientId}`)}><span className="grow"><b>{x.body.description}</b><span className={'tag ' + (x.state === 'erro' || x.state === 'revisar' ? 'warn' : '')}>{L[x.state]}</span>{x.message && x.state !== 'local' && <small>{x.message}</small>}</span><b>{brl(x.body.cents)}</b></button>)}</div></Section>;
}
