import { useEffect, useMemo, useState } from 'react';
import { Bell, ChevronDown, ChevronRight, CircleUserRound, Plus, Share2, ShieldCheck, Smartphone, Users } from 'lucide-react';
import { api, clearCache, dequeue, load, loadHome, loadMe, put, useData, useEntry, useOnline, useQueue, wipe } from './data.ts';
import { brl, Btn, Chip, DateIn, CopyBtn, Empty, go, Head, Link, Mark, Note, Section, Select, Sheet, Skeleton, Switch, Text, toast, useAct } from './ui.tsx';
import { CodeKeep, InstallSheet, isApple, isInstalled, isPhone } from './install.tsx';
import { totals } from './group.ts';
import { useCount } from './motion.ts';
import { QR } from './qr.tsx';
import { clearReceived, received } from './share.ts';
import { CATEGORIES, FEATURES, GROUP_TYPES, PRESETS, type Feature, type GroupType } from '../shared/catalog.ts';
import { br, brTime } from '../shared/dates.ts';

// ---------- entrada ----------
export function CodeSheet({ code, onClose, renewed, user }: { code: string; onClose: () => void; renewed?: boolean; user?: { id: string; name: string } }) {
  return <Sheet title={renewed ? 'Seu novo código' : 'Guarde seu código pessoal'} onClose={onClose} foot={<Btn kind="main" className="full" onClick={onClose}>Já guardei</Btn>}>
    <p>{renewed ? 'O código antigo deixou de funcionar, mesmo que esteja salvo no celular. Guarde este no lugar.' : 'Ele abre sua conta em outro aparelho, com os mesmos grupos e valores.'} Não mostre a ninguém: quem tem o código entra como você.</p>
    <div className="code" data-testid="codigo">{code}</div>
    <CodeKeep code={code} user={user} />
    <p className="hint">Por segurança, ele aparece só agora. Se perder, gere outro no seu perfil enquanto estiver conectado.</p></Sheet>;
}
export function Entry({ token }: { token?: string }) {
  const me = useEntry<any>('me').data;
  const [mode, setMode] = useState<'novo' | 'codigo'>(() => (isInstalled() ? 'codigo' : 'novo')), [name, setName] = useState(''), [code, setCode] = useState(''), [fresh, setFresh] = useState<{ code: string; user: { id: string; name: string } } | null>(null), [next, setNext] = useState('/');
  const [inv, setInv] = useState<any>(null), [invErr, setInvErr] = useState(''), [show, setShow] = useState(false), link = code.includes('/voltar/'), a = useAct();
  useEffect(() => { if (token) api('GET', '/invites/' + token).then(setInv, (e) => setInvErr(e.message)); }, [token]);
  const join = async () => (token && !invErr ? '/g/' + (await api('POST', `/invites/${token}/join`, {})).id : '/');
  const submit = (e: any) => { e.preventDefault(); const back = /voltar\/([\w-]{20,})/.exec(code)?.[1]; if (mode === 'codigo' && back) return go('/voltar/' + back); void a.run(async () => {
    if (mode === 'codigo') { await api('POST', '/recover', { code }); const to = await join(); await clearCache(); await loadMe(); await loadHome(); go(to, true); }
    else { const r = await api('POST', '/session', { name }); await clearCache(); setFresh(r); setNext(await join()); }
  }); };
  const enter = () => void a.run(async () => { const to = await join(); await loadHome(); go(to, true); });
  return <main id="conteudo" tabIndex={-1} style={{ maxWidth: 480 }}>
    <div className="row" style={{ margin: '12px 0 40px' }}><Mark size={36} /><b style={{ fontSize: '1.375rem', letterSpacing: '-.03em' }}>Quites</b></div>
    <h1 className="hero-t">{inv ? inv.group.name : token && !invErr ? 'Abrindo o convite' : 'Divida a conta e fiquem quites.'}</h1>
    <p className="mute" style={{ margin: '14px 0 28px', fontSize: '1.0625rem' }}>{inv ? `${inv.by} chamou você para dividir as despesas. ${inv.group.people === 1 ? 'Já tem 1 pessoa' : `Já são ${inv.group.people} pessoas`} no grupo.` : 'Lance os gastos da viagem ou do churrasco, veja quem deve a quem e pague por Pix.'}</p>
    <div className="stack">
      {invErr && <Note kind="warn">{invErr}</Note>}
      {me ? <>{inv && <Btn kind="main" busy={a.busy} onClick={enter}>Entrar como {me.name}</Btn>}<Btn onClick={() => go('/', true)}>Ir para meus grupos</Btn></>
        : <form className="stack" onSubmit={submit}>
          {isInstalled() && mode === 'codigo' && <Note><b>Já usava o Quites no navegador?</b><br />Entre com seu código pessoal para continuar com os mesmos grupos. Entrar com o nome cria uma pessoa nova.</Note>}
          {mode === 'novo' ? <Text label="Seu nome" hint="É assim que o grupo vai ver você." value={name} onChange={setName} autoComplete="given-name" maxLength={40} required />
            : <><input className="sr" name="username" autoComplete="username" tabIndex={-1} aria-hidden />
              <Text label="Seu código pessoal" name="password" type={show || link ? 'text' : 'password'} value={code} onChange={setCode} autoComplete={link ? 'off' : 'current-password'} autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" required />
              {!link && <Btn kind="text" onClick={() => setShow(!show)}>{show ? 'Esconder código' : 'Mostrar código'}</Btn>}</>}
          <Btn kind="main" type="submit" busy={a.busy}>{mode === 'codigo' ? 'Abrir minha conta' : inv ? 'Entrar no grupo' : 'Começar'}</Btn>
          <Btn kind="text" onClick={() => { a.clear(); setMode(mode === 'novo' ? 'codigo' : 'novo'); }}>{mode === 'novo' ? 'Já tenho um código' : isInstalled() ? 'É minha primeira vez' : 'Entrar com meu nome'}</Btn>
        </form>}
      {a.msg}
      {token && !me && isApple && !isInstalled() && <Note action={<CopyBtn text={location.href} ok="Convite copiado">Copiar</CopyBtn>}><b>Já tem o Quites na tela inicial?</b> Copie o convite, abra o app e toque em Tenho um convite.</Note>}
      {!token && !me && <p className="hint">Recebeu um convite? Abra o link que mandaram para você.</p>}
    </div>
    {fresh && <CodeSheet code={fresh.code} user={fresh.user} onClose={() => { void Promise.all([loadMe(), loadHome()]).then(() => go(next, true)); }} />}
  </main>;
}

/** Volta para a própria conta pelo link que um administrador criou. */
export function Reconnect({ token }: { token: string }) {
  const [i, setI] = useState<any>(null), [err, setErr] = useState(''), a = useAct(), me = useEntry<any>('me').data;
  useEffect(() => { api('GET', '/reconnect/' + token).then(setI, (e) => setErr(e.message)); }, [token]);
  const enter = () => a.run(async () => { const r = await api('POST', '/reconnect/' + token, {}); await clearCache(); await loadMe(); await loadHome(); toast(`Bem-vindo de volta, ${r.name}`); go('/g/' + r.group, true); });
  return <main id="conteudo" tabIndex={-1} style={{ maxWidth: 480 }}><div className="row" style={{ margin: '12px 0 40px' }}><Mark size={36} /><b style={{ fontSize: '1.375rem', letterSpacing: '-.03em' }}>Quites</b></div>
    {err ? <div className="stack"><Note kind="warn">{err}</Note><Btn onClick={() => go('/', true)}>Ir para o início</Btn></div> : !i ? <Skeleton /> : <div className="stack"><h1 className="hero-t">Voltar como {i.name}</h1>
      <p className="mute" style={{ fontSize: '1.0625rem' }}>{i.by} criou este link para {i.name} recuperar o acesso ao grupo {i.group}. Ele funciona uma vez só.</p>
      {me && <Note>Neste aparelho você está como {me.name}. Ao continuar, troca para {i.name}.</Note>}
      {isApple && !isInstalled() && <Note action={<CopyBtn text={location.href} ok="Link copiado">Copiar</CopyBtn>}><b>Usa o Quites pela tela inicial?</b> Copie o link e cole no app, no campo do código. Se entrar por aqui, a conta abre só no navegador.</Note>}
      <Btn kind="main" busy={a.busy} onClick={enter}>Sou eu, entrar</Btn><p className="hint">Não é {i.name}? Feche esta página. Todos do grupo ficam sabendo quando o link é usado.</p>{a.msg}</div>}</main>;
}
function AccountNotes({ me }: { me: any }) {
  const a = useAct(), [code, setCode] = useState(''), rc = me.reconnect, act = (x: string) => a.run(async () => { await api('POST', '/me/reconnect/' + x, {}); await loadMe(); toast(x === 'ok' ? 'Certo' : 'Acesso bloqueado'); });
  return <>{me.limitedUntil && <Note><b>Sua conta voltou.</b> Por segurança, até {brTime(me.limitedUntil)} você vê só este grupo e não altera Pix, código nem confirma pagamentos.</Note>}
    {me.needsCode && <Note action={<Btn busy={a.busy} onClick={() => a.run(async () => { setCode((await api('POST', '/me/code', { endOthers: false })).code); })}>Gerar</Btn>}>Gere um código pessoal novo para não perder o acesso de novo.</Note>}
    {rc && <div className="box need" role="alert"><b>{rc.usedAt ? `Sua conta entrou em um aparelho novo` : `${rc.by} criou um link para entrar na sua conta`}</b><p className="mute">{rc.usedAt ? `Pelo link que ${rc.by} criou no grupo ${rc.group}, em ${brTime(rc.usedAt)}.` : `É para quem perdeu o código, no grupo ${rc.group}.`} Foi você que pediu?</p><div className="grid2"><Btn disabled={a.busy} onClick={() => act('ok')}>Fui eu</Btn><Btn kind="danger" disabled={a.busy} onClick={() => act('bloquear')}>Não, bloquear</Btn></div></div>}{a.msg}
    {code && <CodeSheet renewed code={code} onClose={() => { setCode(''); void loadMe(); }} />}</>;
}
/** Chegou um comprovante pelo compartilhar do Android: escolhe a qual dívida ele pertence. */
export function ReceiptInbox() {
  const me = useEntry<any>('me').data, h = useData<any>('home', '/home'), [f, setF] = useState<File | null | undefined>();
  useEffect(() => { void received().then(setF); }, []);
  const ds = (h.data?.debts ?? []).filter((d: any) => d.debtor === me.id && d.cents - d.pending > 0), url = useMemo(() => (f?.type.startsWith('image/') ? URL.createObjectURL(f) : ''), [f]);
  return <main id="conteudo" tabIndex={-1}><Head title="Enviar comprovante" />{f === undefined || !h.data ? <Skeleton /> : !f ? <Empty title="Nenhum comprovante recebido" action={<Btn onClick={() => go('/', true)}>Ir para o início</Btn>}>Não consegui receber o arquivo. Abra a dívida, toque em Pagar e anexe por lá.</Empty> : <div className="stack">
    {url ? <img className="photo" style={{ maxHeight: 200 }} src={url} alt="Comprovante recebido" /> : <Note>{f.name}</Note>}
    {!ds.length ? <Empty title="Você não tem dívida em aberto">Não há a quem enviar este comprovante.</Empty> : <Section title="Para quem foi este pagamento?"><div className="list">{ds.map((d: any) => <Link key={d.groupId + d.creditor} className="item" to={`/g/${d.groupId}/acertos?comprovante=${d.creditor}`}><span className="grow"><b>{d.creditorName}</b><small>{h.data.groups.find((g: any) => g.id === d.groupId)?.name}</small></span><b>{brl(d.cents - d.pending)}</b><ChevronRight size={18} aria-hidden /></Link>)}</div></Section>}
    <Btn kind="text" onClick={async () => { await clearReceived(); go('/', true); }}>Descartar comprovante</Btn></div>}</main>;
}
function JoinSheet({ onClose }: { onClose: () => void }) {
  const [t, setT] = useState(''), k = /convite\/([\w-]{20,})/.exec(t)?.[1];
  return <Sheet title="Entrar em um grupo" onClose={onClose} foot={<Btn kind="main" disabled={!k} onClick={() => go('/convite/' + k)}>Abrir convite</Btn>}><Text label="Link do convite" value={t} onChange={setT} placeholder="Cole aqui o link que mandaram" autoComplete="off" error={t.trim() && !k ? 'Este link não parece um convite do Quites.' : undefined} /></Sheet>;
}

// ---------- início ----------
export function TopBar({ me }: { me: any }) {
  return <div className="row" style={{ minHeight: 56, marginRight: -8 }}><Link to="/" className="row grow not-w" style={{ textDecoration: 'none', gap: 10 }} aria-label="Quites, início"><Mark /><b style={{ fontSize: '1.25rem', letterSpacing: '-.03em' }}>Quites</b></Link><h1 className="grow only-w">Minhas contas</h1>
    <Link to="/avisos" className="icon" aria-label={me.unread ? `Avisos, ${me.unread} não lidos` : 'Avisos'}><Bell size={22} aria-hidden />{me.unread > 0 && <span className="dot" aria-hidden>{me.unread > 9 ? '9+' : me.unread}</span>}</Link>
    <Link to="/perfil" className="icon" aria-label="Meu perfil"><CircleUserRound size={22} aria-hidden /></Link></div>;
}
export function Equals({ owe, get, to }: { owe: number; get: number; to: (k: 'devo' | 'receber') => void }) {
  const nOwe = useCount(owe), nGet = useCount(get);
  const max = Math.max(owe, get), w = (v: number) => (max ? `${Math.max(v ? 3 : 0, (v / max) * 100)}%` : '100%');
  return <div className="equals"><button onClick={() => to('devo')} data-testid="devo"><span className="t"><span>Devo <ChevronRight size={17} aria-hidden /></span><b>{brl(nOwe)}</b></span><span className="b" aria-hidden><i style={{ width: w(owe) }} /></span></button>
    <button className="in" onClick={() => to('receber')} data-testid="receber"><span className="t"><span>Tenho a receber <ChevronRight size={17} aria-hidden /></span><b>{brl(nGet)}</b></span><span className="b" aria-hidden><i style={{ width: w(get) }} /></span></button></div>;
}
export const signed = (c: number) => (c > 0 ? '+ ' : c < 0 ? '- ' : '') + brl(Math.abs(c));
export function StaleNote({ at, error }: { at?: number; error?: string }) {
  const on = useOnline(); if (on && !error) return null;
  return <Note kind="off">{on ? error : 'Sem conexão.'}{at ? ` Mostrando os dados de ${brTime(new Date(at).toISOString())}.` : ''}</Note>;
}
export function Home() {
  const me = useEntry<any>('me').data, h = useData<any>('home', '/home'), q = useQueue(), [k, setK] = useState<null | 'devo' | 'receber' | 'saldo'>(null), [join, setJoin] = useState(false);
  if (!me) return null;
  const t = h.data ? totals(h.data.debts, me.id) : null, every = h.data?.groups ?? [], groups = every.filter((g: any) => !g.archived), old = every.filter((g: any) => g.archived), trash = h.data?.trash ?? [], a = useAct(), stuck = q.find((x) => x.state === 'erro' || x.state === 'revisar'), lost = stuck && h.data && !every.some((g: any) => g.id === stuck.groupId);
  const row = (g: any) => { const x = totals(h.data.debts.filter((d: any) => d.groupId === g.id), me.id); return <Link key={g.id} to={'/g/' + g.id} className="item"><span className="cat"><Users size={19} aria-hidden /></span><span className="grow"><b>{g.name}</b><small>{g.active ? `${g.people} ${g.people === 1 ? 'pessoa' : 'pessoas'}, ${brl(g.spent)} gastos` : 'Você saiu deste grupo'}</small>{g.status !== 'ativo' && <span className={'tag ' + (g.status === 'quitado' ? 'ok' : '')}>{g.status === 'quitado' ? 'Quitado' : 'Em acerto final'}</span>}</span>
            <span className="val">{x.owe > 0 && <span><small>Devo</small><b>{brl(x.owe)}</b></span>}{x.get > 0 && <span><small>A receber</small><b className="green">{brl(x.get)}</b></span>}{!x.owe && !x.get && <small>Sem dívidas</small>}</span></Link>; };
  return <main id="conteudo" tabIndex={-1}><TopBar me={me} />
    <div className="stack-s" style={{ marginTop: 8 }}><StaleNote at={h.at} error={h.data ? h.error : undefined} /><AccountNotes me={me} />
      {stuck && (lost ? <Note kind="warn" action={<Btn onClick={() => dequeue(stuck.clientId)}>Descartar</Btn>}>"{stuck.body.description}", lançado sem internet, é de um grupo que não existe mais.</Note> : <Note kind="warn" action={<Btn onClick={() => go('/g/' + stuck.groupId)}>Ver</Btn>}>Um lançamento feito sem internet precisa da sua revisão.</Note>)}
      {!me.pix && !me.limitedUntil && t && t.get > 0 && <Note action={<Btn onClick={() => go('/perfil')}>Cadastrar</Btn>}>Cadastre seu Pix para receber.</Note>}</div>
    {!h.data ? (h.error ? <Note kind="warn" action={<Btn onClick={h.reload}>Tentar de novo</Btn>}>{h.error}</Note> : <Skeleton />) : <>
      {every.length > 0 && <><Equals owe={t!.owe} get={t!.get} to={setK} />
        <button className="net" onClick={() => setK('saldo')} data-testid="saldo"><span>Saldo líquido<small style={{ display: 'block' }}>O que sobra se tudo for acertado</small></span><b>{signed(t!.net)}</b></button></>}
      <Section title="Meus grupos" action={groups.length > 0 && <Link to="/novo" className="link"><Plus size={18} aria-hidden />Novo grupo</Link>}>
        {!groups.length ? <Empty title="Nenhum grupo ainda" action={<Btn kind="main" onClick={() => go('/novo')}><Plus size={18} aria-hidden />Criar grupo</Btn>}>Crie um grupo e mande o convite. Se alguém já criou, abra o link que mandaram para você.</Empty>
          : <div className="list">{groups.map(row)}</div>}
        {!me.limitedUntil && <Btn kind="text" onClick={() => setJoin(true)}>Tenho um convite</Btn>}</Section>{join && <JoinSheet onClose={() => setJoin(false)} />}
      {old.length > 0 && <details style={{ marginTop: 20 }}><summary>Arquivados ({old.length}) <ChevronDown size={18} aria-hidden /></summary><div className="list">{old.map(row)}</div></details>}
      {trash.length > 0 && <details style={{ marginTop: 8 }}><summary>Excluídos ({trash.length}) <ChevronDown size={18} aria-hidden /></summary><p className="mute">Somem de vez 30 dias depois da exclusão.</p><div className="list">{trash.map((g: any) => <div className="item" key={g.id}><span className="grow"><b>{g.name}</b><small>Excluído por {g.by} em {br(new Date(g.deletedAt).toISOString())}</small></span><Btn busy={a.busy} onClick={() => a.run(async () => { await api('POST', `/groups/${g.id}/restore`, {}); await loadHome(); toast('Grupo de volta'); })}>Trazer de volta</Btn></div>)}</div>{a.msg}</details>}</>}
    {k && h.data && <Sheet title={{ devo: 'O que devo', receber: 'O que tenho a receber', saldo: 'Saldo líquido' }[k]} onClose={() => setK(null)}>
      {k === 'saldo' && <><p>As dívidas de cada lado continuam abertas até serem pagas ou abatidas. O saldo líquido é só a diferença.</p><dl className="kv"><div><dt>Tenho a receber</dt><dd>{brl(t!.get)}</dd></div><div><dt>Devo</dt><dd>- {brl(t!.owe)}</dd></div><div><dt>Saldo líquido</dt><dd>{signed(t!.net)}</dd></div></dl></>}
      {k !== 'saldo' && (() => { const l = h.data.debts.filter((d: any) => (k === 'devo' ? d.debtor : d.creditor) === me.id); return !l.length ? <Empty title={k === 'devo' ? 'Você não deve nada' : 'Ninguém deve a você'} /> : <div className="list">{l.map((d: any) => <Link key={d.groupId + d.debtor + d.creditor} to={`/g/${d.groupId}/divida/${d.debtor}/${d.creditor}`} className="item"><span className="grow"><b>{k === 'devo' ? d.creditorName : d.debtorName}</b><small>{groups.find((g: any) => g.id === d.groupId)?.name}{d.pending ? `. ${brl(d.pending)} aguardando confirmação` : ''}</small></span><b>{brl(d.cents)}</b><ChevronRight size={18} aria-hidden /></Link>)}</div>; })()}
    </Sheet>}
  </main>;
}

// ---------- novo grupo ----------
export function NewGroup() {
  const [type, setType] = useState<GroupType>('viagem'), [name, setName] = useState(''), [sd, setSd] = useState(''), [ed, setEd] = useState(''), [cats, setCats] = useState<string[]>(PRESETS.viagem.on), [own, setOwn] = useState<string[]>([]), [ot, setOt] = useState(''), [feats, setFeats] = useState<Feature[]>(PRESETS.viagem.features), a = useAct();
  const pick = (t: GroupType) => { setType(t); setCats(PRESETS[t].on); setFeats(PRESETS[t].features); };
  const tog = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const addOwn = () => { const v = ot.trim(); if (v && !own.includes(v)) setOwn([...own, v]); setOt(''); };
  const save = (e: any) => { e.preventDefault(); void a.run(async () => { const { id } = await api('POST', '/groups', { name, type, startDate: sd || null, endDate: ed || null, categories: [...cats, ...[...own, ...(ot.trim() ? [ot.trim()] : [])].map((n) => ({ name: n }))], features: feats }); await loadHome(); sessionStorage.setItem('convidar', id); go('/g/' + id, true); }); };
  const pre = PRESETS[type];
  return <main id="conteudo" tabIndex={-1}><Head title="Novo grupo" /><form className="stack" onSubmit={save}>
    <div className="stack-s"><span className="lab" id="tp">Ocasião</span><div className="wrap" role="group" aria-labelledby="tp">{(Object.keys(GROUP_TYPES) as GroupType[]).map((t) => <Chip key={t} on={type === t} onClick={() => pick(t)}>{GROUP_TYPES[t]}</Chip>)}</div></div>
    <Text label="Nome do grupo" value={name} onChange={setName} placeholder={{ viagem: 'Angra em dezembro', churrasco: 'Churrasco de sábado', restaurante: 'Jantar da turma', festa: 'Aniversário da Lia', outro: 'Casa nova' }[type]} maxLength={60} required />
    {(type === 'viagem' || type === 'festa') && <div className="grid2"><DateIn label="Começa em" value={sd} onChange={setSd} /><DateIn label="Termina em" value={ed} min={sd} onChange={setEd} /></div>}
    <div className="stack-s"><span className="lab" id="ct">O que vocês vão dividir?</span><div className="wrap" role="group" aria-labelledby="ct">{[...pre.on, ...pre.off].map((c) => <Chip key={c} on={cats.includes(c)} onClick={() => setCats(tog(cats, c))}>{CATEGORIES[c]}</Chip>)}{own.map((c) => <Chip key={c} on onClick={() => setOwn(own.filter((x) => x !== c))}>{c}</Chip>)}</div>
      <div className="row"><input aria-label="Categoria personalizada" placeholder="Outra categoria" value={ot} maxLength={30} onChange={(e) => setOt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOwn(); } }} /><Btn onClick={addOwn} disabled={!ot.trim()}>Incluir</Btn></div><p className="hint">Dá para começar com poucas. Quem administra muda isso depois.</p></div>
    <details open={type === 'viagem'}><summary>Ferramentas do grupo ({feats.length})</summary>{(Object.keys(FEATURES) as Feature[]).map((f) => <Switch key={f} label={FEATURES[f].label} hint={FEATURES[f].hint} on={feats.includes(f)} onChange={() => setFeats(tog(feats, f))} />)}</details>
    {a.msg}<div className="save"><Btn kind="main" type="submit" busy={a.busy}>Criar grupo</Btn></div></form></main>;
}

// ---------- avisos ----------
export function Notices() {
  const n = useData<any[]>('avisos', '/notifications'), me = useEntry<any>('me').data;
  const read = async (id?: number) => { await api('POST', '/notifications/read', id ? { id } : {}).catch(() => {}); await Promise.all([n.reload(), loadMe()]); };
  return <main id="conteudo" tabIndex={-1}><Head title="Avisos">{me?.unread > 0 && <Btn kind="text" onClick={() => read()}>Marcar como lidos</Btn>}</Head><StaleNote at={n.at} />
    {!n.data ? <Skeleton /> : !n.data.length ? <Empty title="Nenhum aviso">Novas despesas, propostas, cobranças e lembretes aparecem aqui.</Empty>
      : <div className="list">{n.data.map((x) => <Link key={x.id} to={x.link} className="item" onClickCapture={() => { if (!x.readAt) void read(x.id); }}><span className="grow"><b style={{ fontWeight: x.readAt ? 450 : 650 }}>{x.title}</b><span>{x.body}</span><small>{x.groupName ? x.groupName + ', ' : ''}{brTime(x.createdAt)}</small></span>{!x.readAt && <span className="tag ok">Novo</span>}</Link>)}</div>}</main>;
}

// ---------- perfil ----------
const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export function PixForm({ onDone }: { onDone: () => void }) {
  const me = useEntry<any>('me').data, p = me.pix, [type, setType] = useState(p?.type ?? 'telefone'), [key, setKey] = useState(p?.key ?? ''), [name, setName] = useState(p?.name ?? ''), [city, setCity] = useState(p?.city ?? ''), a = useAct();
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api('PUT', '/me/pix', { type, key, name, city }); await loadMe(); toast('Pix salvo'); onDone(); }); }}>
    <Select label="Tipo de chave" value={type} onChange={(v: string) => { setType(v); setKey(''); }}><option value="telefone">Celular</option><option value="cpf">CPF</option><option value="cnpj">CNPJ</option><option value="email">E-mail</option><option value="aleatoria">Chave aleatória</option></Select>
    <Text label="Chave Pix" value={key} onChange={setKey} autoComplete="off" inputMode={type === 'telefone' || type === 'cpf' ? 'tel' : undefined} required />
    <Text label="Nome do titular" hint="Como aparece no banco" value={name} onChange={setName} autoComplete="name" required /><Text label="Cidade do titular" value={city} onChange={setCity} autoComplete="address-level2" required />
    <p className="hint">Sua chave fica criptografada e só aparece para quem tem valor em aberto com você.</p>{a.msg}<Btn kind="main" type="submit" busy={a.busy}>Salvar Pix</Btn></form>;
}
export function Profile() {
  const me = useEntry<any>('me').data, s = useData<any[]>('sessoes', '/me/sessions'), [name, setName] = useState(me?.name ?? ''), [sheet, setSheet] = useState<null | 'pix' | 'cod' | 'sair' | 'inst'>(null), [code, setCode] = useState(''), [end, setEnd] = useState(true), a = useAct(), q = useQueue();
  const [tema, setTema] = useState(() => document.documentElement.dataset.tema ?? 'sistema'), [push, setPush] = useState<'on' | 'off' | 'no' | 'neg'>('off');
  const can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  useEffect(() => { void (async () => { if (!can) return setPush('no'); if (Notification.permission === 'denied') return setPush('neg'); const r = await navigator.serviceWorker.getRegistration(); if (!r) return setPush('no'); setPush((await r.pushManager.getSubscription()) ? 'on' : 'off'); })(); }, []);
  if (!me) return null;
  const theme = (t: string) => { setTema(t); if (t === 'sistema') { delete document.documentElement.dataset.tema; try { localStorage.removeItem('quites-tema'); } catch {} } else { document.documentElement.dataset.tema = t; try { localStorage.setItem('quites-tema', t); } catch {} } };
  const toggle = (on: boolean) => a.run(async () => {
    const r = await navigator.serviceWorker.ready;
    if (!on) { const x = await r.pushManager.getSubscription(); if (x) { await api('POST', '/push/remove', { endpoint: x.endpoint }); await x.unsubscribe(); } return setPush('off'); }
    if ((await Notification.requestPermission()) !== 'granted') return setPush('neg');
    let x; try { x = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(me.push) }); } catch { throw new Error('O serviço de avisos deste navegador não respondeu. Tente mais tarde.'); }
    await api('POST', '/push', x.toJSON()); setPush('on');
  });
  return <main id="conteudo" tabIndex={-1}><Head title="Meu perfil" /><div className="cols"><div>
    <form className="row" style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api('PATCH', '/me', { name }); await loadMe(); toast('Nome salvo'); }); }}><div className="grow"><Text label="Nome" value={name} onChange={setName} maxLength={40} required /></div><Btn type="submit" disabled={!name.trim() || name === me.name}>Salvar</Btn></form>
    <Section title="Pix para receber">{me.pix ? <div className="box"><dl className="kv"><div><dt>Chave</dt><dd>{me.pix.masked}</dd></div><div><dt>Titular</dt><dd>{me.pix.name}</dd></div><div><dt>Cidade</dt><dd>{me.pix.city}</dd></div></dl><div className="wrap"><Btn onClick={() => setSheet('pix')}>Alterar</Btn><Btn kind="text" onClick={() => a.run(async () => { await api('DELETE', '/me/pix'); await loadMe(); })}>Remover</Btn></div></div> : <Empty title="Sem Pix cadastrado" action={<Btn kind="main" onClick={() => setSheet('pix')}>Cadastrar Pix</Btn>}>Com ele, quem deve a você recebe o QR Code e o Copia e Cola com o valor certo.</Empty>}</Section>
    {isPhone && !isInstalled() && <Section title="App no celular"><p className="mute" style={{ marginBottom: 12 }}>Coloque o Quites na tela inicial e abra com um toque.</p><Btn onClick={() => setSheet('inst')}><Smartphone size={18} aria-hidden />Ver como instalar</Btn></Section>}
    <Section title="Aparência"><div className="seg" role="group" aria-label="Tema">{[['sistema', 'Do aparelho'], ['claro', 'Claro'], ['escuro', 'Escuro']].map(([k, l]) => <button key={k} aria-pressed={tema === k} onClick={() => theme(k)}>{l}</button>)}</div></Section></div><div>
    <Section title="Avisos"><Switch label="Lembretes de pagamento" hint="No máximo um por semana para cada dívida aberta" on={me.reminders} onChange={(v) => a.run(async () => { await api('PATCH', '/me', { reminders: v }); await loadMe(); })} />
      {push === 'no' || !me.push ? <p className="hint" style={{ marginTop: 12 }}>Este navegador não recebe avisos no aparelho. No iPhone, instale o app na tela de início. Os avisos continuam na central do app.</p> : push === 'neg' ? <p className="hint" style={{ marginTop: 12 }}>Os avisos estão bloqueados nas permissões do navegador para este site.</p> : <Switch label="Avisos neste aparelho" hint="Mesmo com o app fechado" on={push === 'on'} onChange={toggle} />}</Section>
    <Section title="Acesso"><p className="mute" style={{ marginBottom: 12 }}>Para entrar em outro aparelho, use seu código pessoal{me.codeAt ? `, gerado em ${br(new Date(me.codeAt).toISOString())}` : ''}.</p><Btn onClick={() => setSheet('cod')}><ShieldCheck size={18} aria-hidden />Gerar novo código</Btn>
      <div className="list" style={{ marginTop: 12 }}>{s.data?.map((x) => <div key={x.id} className="item"><span className="grow"><b>{/iPhone|iPad/.test(x.device) ? 'iPhone ou iPad' : /Android/.test(x.device) ? 'Android' : /Windows/.test(x.device) ? 'Windows' : /Mac/.test(x.device) ? 'Mac' : 'Outro aparelho'}{x.current ? ' (este)' : ''}</b><small>Último uso em {brTime(x.seen_at)}</small></span>{!x.current && <Btn onClick={() => a.run(async () => { await api('DELETE', '/me/sessions/' + x.id); await s.reload(); })}>Encerrar</Btn>}</div>)}</div>
      <Btn kind="text" onClick={() => setSheet('sair')}>Sair deste aparelho</Btn></Section>{a.msg}</div></div>
    {sheet === 'inst' && <InstallSheet onClose={() => setSheet(null)} />}
    {sheet === 'pix' && <Sheet title="Pix para receber" onClose={() => setSheet(null)}><PixForm onDone={() => setSheet(null)} /></Sheet>}
    {sheet === 'cod' && !code && <Sheet title="Gerar novo código?" onClose={() => setSheet(null)} foot={<Btn kind="main" busy={a.busy} onClick={() => a.run(async () => { const r = await api('POST', '/me/code', { endOthers: end }); setCode(r.code); await loadMe(); await s.reload(); })}>Gerar código</Btn>}><p>O código atual para de funcionar na hora.</p><Switch label="Sair dos outros aparelhos" hint="Recomendado se alguém viu seu código" on={end} onChange={setEnd} />{a.msg}</Sheet>}
    {code && <CodeSheet renewed code={code} onClose={() => { setCode(''); setSheet(null); }} />}
    {sheet === 'sair' && <Sheet title="Sair deste aparelho?" onClose={() => setSheet(null)} foot={<Btn kind="danger" busy={a.busy} onClick={() => a.run(async () => { const r = await navigator.serviceWorker?.getRegistration(); const x = await r?.pushManager?.getSubscription().catch(() => null); if (x) await api('POST', '/push/remove', { endpoint: x.endpoint }).catch(() => {}); await api('POST', '/logout', {}); await wipe(); await clearReceived(); await put('me', null); go('/', true); })}>Sair</Btn>}><p>Você vai precisar do seu código pessoal para voltar. Se não guardou, gere um novo antes.</p>{q.length > 0 && <Note kind="warn">{q.length === 1 ? 'Há 1 lançamento que ainda não foi enviado. Ele será apagado.' : `Há ${q.length} lançamentos que ainda não foram enviados. Eles serão apagados.`}</Note>}{a.msg}</Sheet>}
  </main>;
}

export function InviteSheet({ g, onClose }: { g: any; onClose: () => void }) {
  const a = useAct(), inv = g.invites[0], url = inv ? `${location.origin}/convite/${inv.token}` : '';
  useEffect(() => { if (!inv) void a.run(async () => { await api('POST', `/groups/${g.id}/invites`, {}); await load('g:' + g.id, '/groups/' + g.id); }); }, []);
  const text = `Entre no grupo "${g.name}" no Quites para dividirmos as despesas: ${url}`;
  return <Sheet title="Convidar para o grupo" onClose={onClose}><p>Mostre o QR Code para quem está do lado. É só apontar a câmera do celular.</p>{a.msg}{inv ? <><QR text={url} label="QR Code do convite" /><p>Quem está longe entra pelo link:</p><div className="pixcode" data-testid="convite">{url}</div><div className="grid2"><CopyBtn text={url} ok="Link copiado">Copiar link</CopyBtn><Btn kind="main" onClick={() => (navigator.share ? navigator.share({ text }).catch(() => {}) : window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener'))}><Share2 size={17} aria-hidden />Compartilhar</Btn></div><p className="hint">Vale até {br(new Date(inv.expiresAt).toISOString())}. Você pode revogar o link nos ajustes do grupo.</p></> : !a.error && <Skeleton n={2} />}</Sheet>;
}
