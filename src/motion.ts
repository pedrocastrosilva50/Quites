/** Movimento curto, só para mostrar o que mudou. Nada passa de um quarto de segundo, e quem pede menos movimento não vê nenhum. */
import { useEffect, useRef, useState } from 'react';
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.2,.8,.2,1)';
export function play(el: Element | null, frames: Keyframe[], ms: number) { if (el && !calm()) return el.animate(frames, { duration: ms, easing: EASE }); }

const level = (p: string) => (p === '/' ? 0 : /^\/g\/[^/]+(\/(despesas|acertos|plano.*))?$/.test(p) ? 1 : 2 + p.split('/').length);
/** Entrar numa tela vem da direita, voltar vem da esquerda, trocar de aba só aparece de leve. */
export function slide(from: string, to: string) {
  const d = Math.sign(level(to) - level(from));
  play(document.getElementById('conteudo'), [{ opacity: 0.25, transform: d ? `translateX(${d * 18}px)` : 'translateY(5px)' }, { opacity: 1, transform: 'none' }], 150);
}
/** Conta do valor antigo até o novo quando um saldo muda. Na primeira vez mostra direto. */
export function useCount(v: number) {
  const [n, set] = useState(v), cur = useRef(v);
  useEffect(() => {
    if (cur.current === v) return;
    if (calm() || document.visibilityState !== 'visible') { cur.current = v; set(v); return; }
    const a = cur.current, t0 = performance.now(); let id = 0;
    const f = (t: number) => { const k = Math.min(1, (t - t0) / 240), x = Math.round(a + (v - a) * (1 - (1 - k) ** 3)); cur.current = x; set(x); if (k < 1) id = requestAnimationFrame(f); };
    id = requestAnimationFrame(f); return () => { cancelAnimationFrame(id); };
  }, [v]);
  return n;
}
/** Toque leve no aparelho ao concluir algo (Android; o iPhone não permite para sites). */
export const buzz = () => { try { if (!calm()) navigator.vibrate?.(12); } catch { /* sem suporte */ } };
