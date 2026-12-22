/** Guia para colocar o Quites na tela inicial. Aparece uma vez por aparelho, só no celular e só fora do app instalado. */
import { useEffect, useState, useSyncExternalStore, type ReactNode, type FormEvent } from 'react';
import { Copy, Ellipsis, EllipsisVertical, KeyRound, Menu, Share, Smartphone, SquarePlus, NotebookPen } from 'lucide-react';
import { api, loadMe, useEntry } from './data.ts';
import { Btn, copy, CopyBtn, Mark, Note, Sheet, toast, useAct } from './ui.tsx';

const ua = navigator.userAgent;
/** iPad recente se apresenta como Mac; a tela de toque entrega. */
export const isApple = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/.test(ua);
export const isPhone = isApple || isAndroid;
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
/** Instagram, Facebook e outros abrem links num navegador próprio, que não instala nada. */
const inOtherApp = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|musical_ly|BytedanceWebview|; wv\)/.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua));
const safari = isApple && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) ? Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0) : null;
const samsung = /SamsungBrowser/.test(ua);

// O Android avisa que dá para instalar logo ao abrir a página. Guardamos o aviso para usar no nosso botão.
let offer: any = null, done = false;
const subs = new Set<() => void>(), emit = () => subs.forEach((f) => f());
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; emit(); });
addEventListener('appinstalled', () => { offer = null; done = true; seen(); emit(); });
const useOffer = () => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => (done ? 'feito' : offer ? 'pronto' : 'manual'));

const KEY = 'quites-guia-instalar';
const wasSeen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };
const seen = () => { try { localStorage.setItem(KEY, '1'); } catch { /* sem armazenamento, não insistimos */ } };

const Step = ({ n, icon, children }: { n: number; icon: ReactNode; children: ReactNode }) => <li className="passo"><span className="n" aria-hidden>{n}</span><p>{children}</p><span className="ic" aria-hidden>{icon}</span></li>;

/** Formas de não perder o código. Um site não grava nas notas sozinho: a pessoa escolhe onde guardar. */
export function CodeKeep({ code, user }: { code: string; user?: { id: string; name: string } }) {
  const me = useEntry<any>('me').data, [sent, setSent] = useState(false), u = user ?? me;
  // O final do identificador separa duas contas com o mesmo nome: sem ele, o cofre trocaria o código de uma pelo da outra.
  const who = u ? `${u.name} (${u.id.slice(-4)})` : 'Quites';
  const share = () => navigator.share({ title: 'Meu código do Quites', text: `Meu código do Quites: ${code}\nPara entrar, abra ${location.origin} e toque em Já tenho um código.\nNão mande para ninguém: quem tem o código entra como você.` }).catch((e) => { if (e?.name !== 'AbortError') void copy(code, 'Código copiado. Cole nas suas notas.'); });
  const keep = (e: FormEvent) => {
    e.preventDefault();
    const Cred = (window as any).PasswordCredential;
    try { if (Cred) void navigator.credentials.store(new Cred({ id: who, password: code, name: who })).catch(() => {}); } catch { /* o navegador não deixou; o aviso abaixo orienta */ }
    history.replaceState(history.state, ''); setSent(true); // o envio do formulário é o que faz o iPhone oferecer salvar
  };
  return <div className="stack">
    {isPhone && typeof navigator.share === 'function' && <Btn kind="main" className="full" onClick={share}><NotebookPen size={18} aria-hidden />Salvar nas notas</Btn>}
    <CopyBtn text={code} ok="Código copiado">Copiar código</CopyBtn>
    {!sent ? <form onSubmit={keep} method="post" className="stack">
      <input className="sr" name="username" autoComplete="username" value={who} readOnly tabIndex={-1} aria-hidden />
      <input className="sr" type="password" name="password" autoComplete="new-password" value={code} readOnly tabIndex={-1} aria-hidden />
      <Btn type="submit"><KeyRound size={17} aria-hidden />Guardar como senha</Btn>
    </form> : <p className="hint" role="status">Se o celular perguntar, toque em salvar. Se não aparecer nada, guarde nas notas ou copie o código.</p>}
  </div>;
}

/** O iPhone guarda o app instalado separado do Safari, então pode ser preciso entrar com o código. */
function CodeHelp({ why }: { why: string }) {
  const [code, setCode] = useState(''), [ask, setAsk] = useState(false), a = useAct();
  return <div className="box"><div className="row"><KeyRound size={20} aria-hidden /><b className="grow">Tenha seu código pessoal à mão</b></div><p className="mute">{why} Use o código, não o nome, para continuar com os mesmos grupos.</p>
    {code ? <><div className="code">{code}</div><CodeKeep code={code} /></>
      : !ask ? <Btn kind="text" onClick={() => setAsk(true)}>Não guardei meu código</Btn>
        : <><p>Vou gerar um novo. O código antigo deixa de funcionar, e seus aparelhos continuam conectados.</p><Btn busy={a.busy} onClick={() => a.run(async () => { const r = await api('POST', '/me/code', { endOthers: false }); setCode(r.code); await copy(r.code, 'Código copiado'); void loadMe(); })}>Gerar e copiar</Btn></>}{a.msg}</div>;
}

export function InstallSheet({ onClose }: { onClose: () => void }) {
  const st = useOffer(), a = useAct(), close = () => { seen(); onClose(); };
  const install = () => a.run(async () => { const e = offer; offer = null; await e.prompt(); const r = await e.userChoice; emit(); if (r.outcome === 'accepted') { seen(); toast('Instalando. O ícone aparece na tela inicial.'); onClose(); } });
  const auto = isAndroid && !inOtherApp && st === 'pronto';
  return <Sheet title="Quites na sua tela inicial" onClose={close} foot={st === 'feito' ? <Btn kind="main" onClick={close}>Fechar</Btn> : auto ? <><Btn kind="main" busy={a.busy} onClick={install}><Smartphone size={18} aria-hidden />Instalar</Btn><Btn kind="text" onClick={close}>Agora não</Btn></> : <Btn onClick={close}>{inOtherApp ? 'Fechar' : 'Entendi'}</Btn>}>
    {st === 'feito' ? <Note kind="ok">Pronto. Abra o Quites pelo ícone na tela inicial.</Note> : <>
      <div className="row"><span className="app-ic"><Mark size={38} /></span><p className="grow">Abra as contas com um toque, em tela cheia, e consulte mesmo sem internet. Não ocupa quase nada e não passa pela loja.</p></div>
      {inOtherApp ? <><Note>Este link abriu dentro de outro aplicativo, e daqui não dá para instalar.</Note><ol className="passos"><Step n={1} icon={<Copy size={22} />}>Copie o endereço do Quites no botão abaixo.</Step><Step n={2} icon={<Smartphone size={22} />}>Cole no <b>{isApple ? 'Safari' : 'Chrome'}</b> e entre com seu código pessoal.</Step></ol><CopyBtn text={location.origin} ok="Endereço copiado">Copiar endereço</CopyBtn><CodeHelp why="O outro navegador vai pedir para entrar de novo." /></>
        : isApple ? <><ol className="passos">
          {safari !== null && safari >= 26 ? <><Step n={1} icon={<Ellipsis size={24} />}>Toque nos <b>três pontinhos</b>, ao lado do endereço.</Step><Step n={2} icon={<Share size={22} />}>Toque em <b>Compartilhar</b>.</Step></>
            : <Step n={1} icon={<Share size={22} />}>Toque em <b>Compartilhar</b>, na barra do navegador.</Step>}
          <Step n={safari !== null && safari >= 26 ? 3 : 2} icon={<SquarePlus size={22} />}>Role a lista e toque em <b>Adicionar à Tela de Início</b>.</Step>
          <Step n={safari !== null && safari >= 26 ? 4 : 3} icon={<Mark size={24} />}>Toque em <b>Adicionar</b>. Se aparecer a opção de abrir como app, deixe ligada.</Step></ol>
          <p className="hint">{safari !== null && safari >= 26 ? 'Se o botão Compartilhar já estiver visível na barra, comece por ele.' : 'Não achou Compartilhar? Toque antes nos três pontinhos, ao lado do endereço.'}</p><CodeHelp why="Na primeira vez que abrir pelo ícone, o iPhone pode pedir para entrar de novo." /></>
          : auto ? <p>Toque em <b>Instalar</b> e confirme. Você continua com a mesma conta.</p>
            : <><ol className="passos"><Step n={1} icon={samsung ? <Menu size={22} /> : <EllipsisVertical size={22} />}>Abra o <b>menu do navegador</b>, {samsung ? 'na barra de baixo' : 'nos três pontinhos'}.</Step><Step n={2} icon={<SquarePlus size={22} />}>{samsung ? <>Toque em <b>Adicionar página a</b> e escolha <b>Tela inicial</b>.</> : <>Toque em <b>Adicionar à tela inicial</b> ou <b>Instalar app</b>.</>}</Step><Step n={3} icon={<Mark size={24} />}>Confirme. O ícone do Quites aparece junto dos seus apps.</Step></ol><p className="hint">Se o menu não mostrar essa opção, abra o Quites no Chrome.</p></>}{a.msg}</>}
  </Sheet>;
}

/** Abre o guia sozinho no primeiro acesso pelo celular, sem interromper um lançamento nem outro painel. */
export function FirstVisitGuide({ path }: { path: string }) {
  const [open, setOpen] = useState(false), calm = path === '/' || /^\/g\/[^/]+$/.test(path);
  useEffect(() => {
    if (!isPhone || isInstalled() || wasSeen() || !calm || open) return;
    const t = setInterval(() => { if (!document.querySelector('dialog[open]')) { clearInterval(t); seen(); setOpen(true); } }, 1200);
    return () => clearInterval(t);
  }, [path, open]);
  return open ? <InstallSheet onClose={() => setOpen(false)} /> : null;
}
