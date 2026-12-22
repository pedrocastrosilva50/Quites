import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Bell, CircleUserRound, House, Plus, Users } from 'lucide-react';
import './styles.css';
import { FirstVisitGuide } from './install.tsx';
import { load, loadMe, refreshQueue, startPulse, syncNow, useEntry } from './data.ts';
import { Btn, go, Link, Mark, Note, Skeleton, updateReady, Toasts, usePath } from './ui.tsx';
import { Entry, Home, NewGroup, Notices, Profile, ReceiptInbox, Reconnect } from './screens-base.tsx';
import { GroupScreen } from './screens-group.tsx';

function App() {
  const path = usePath(), me = useEntry<any>('me'), home = useEntry<any>('home'), p = path.split('/').filter(Boolean), [ready, setReady] = useState(false);
  useEffect(() => { void loadMe().then(() => { setReady(true); void refreshQueue().then(syncNow); }); }, []);
  useEffect(() => { if (me.data?.id) { void refreshQueue(); void load('home', '/home'); } }, [me.data?.id]);
  useEffect(() => { if (ready) document.getElementById('conteudo')?.focus({ preventScroll: true }); }, [path]);
  if (p[0] === 'convite' && p[1]) return ready ? <Entry key={p[1]} token={p[1]} /> : <main><Skeleton /></main>;
  if (p[0] === 'voltar' && p[1]) return ready ? <Reconnect key={p[1]} token={p[1]} /> : <main><Skeleton /></main>;
  if (!me.data) {
    if (!ready) return <main><div className="row" style={{ minHeight: 56 }}><Mark /></div><Skeleton /></main>;
    if (me.error && me.status !== 401) return <main><Note kind="warn" action={<Btn onClick={() => loadMe()}>Tentar de novo</Btn>}>{me.error}</Note></main>;
    return <Entry />;
  }
  const cur = (to: string) => (path === to || (to !== '/' && path.startsWith(to)) ? 'page' : undefined);
  return <div className="shell"><a className="skip" href="#conteudo">Ir para o conteúdo</a>
    <aside className="side"><Link to="/" className="brand"><Mark />Quites</Link><Link to="/" aria-current={cur('/')}><House size={20} aria-hidden />Início</Link><Link to="/novo" aria-current={cur('/novo')}><Plus size={20} aria-hidden />Novo grupo</Link>
      {home.data?.groups.length > 0 && <><h2>Grupos</h2><nav aria-label="Grupos">{home.data.groups.slice(0, 12).map((g: any) => <Link key={g.id} to={'/g/' + g.id} aria-current={cur('/g/' + g.id)}><Users size={18} aria-hidden />{g.name}</Link>)}</nav></>}
      <div className="end"><Link to="/avisos" aria-current={cur('/avisos')}><Bell size={20} aria-hidden />Avisos{me.data.unread > 0 && ` (${me.data.unread})`}</Link><Link to="/perfil" aria-current={cur('/perfil')}><CircleUserRound size={20} aria-hidden />{me.data.name}</Link></div></aside>
    {p[0] === 'g' && p[1] ? <GroupScreen key={p[1]} id={p[1]} rest={p.slice(2)} /> : p[0] === 'novo' ? <NewGroup /> : p[0] === 'avisos' ? <Notices /> : p[0] === 'perfil' ? <Profile /> : p[0] === 'comprovante' ? <ReceiptInbox /> : <Home />}
    <FirstVisitGuide path={path} /></div>;
}
createRoot(document.getElementById('app')!).render(<StrictMode><App /><Toasts /></StrictMode>);
startPulse();
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller; // versão nova só interessa a quem já tinha uma
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').then((r) => document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void r.update().catch(() => {}); }), () => {}));
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) updateReady(); });
  navigator.serviceWorker.addEventListener('message', (e) => { if (typeof e.data?.link === 'string' && e.data.link.startsWith('/')) go(e.data.link); });
}
