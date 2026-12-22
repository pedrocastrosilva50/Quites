/** Interpreta o texto lido de uma nota: só o valor total e uma sugestão de categoria. */
export interface ReceiptResult {
  total: number | null; confidence: 'alta' | 'duvida' | 'falhou'; reason: string;
  candidates: { label: string; cents: number }[]; category: string | null;
}
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const MONEY = /(\d{1,3}(?:[. ]\d{3})+|\d+)\s?[,.]\s?(\d{2})(?!\d)/g;
const money = (line: string) => [...line.matchAll(MONEY)].map((m) => Number(m[1].replace(/\D/g, '')) * 100 + Number(m[2]));

const WORDS: [string, RegExp][] = [
  ['combustivel', /posto|gasolina|etanol|diesel|combust|litros?\b|bomba|ipiranga|petrobras/],
  ['pedagios', /pedagio|concessionaria|rodovia|praca de/],
  ['hospedagem', /hotel|pousada|hospedag|diaria|check-?in|hostel/],
  ['restaurantes', /restaurante|lanchonete|pizzaria|churrascaria|couvert|garcom|taxa de servico|mesa\b|burger|bistro/],
  ['estacionamento', /estacionamento|park(ing)?\b|valet/],
  ['bebidas', /adega|distribuidora de bebidas|cervejaria|choperia/],
  ['ingressos', /ingresso|bilheteria|cinema|teatro/],
  ['passeios', /passeio|lancha|escuna|turismo|marina|mergulho/],
  ['carnes', /acougue|boutique de carnes|casa de carnes/],
  ['mercado', /mercado|supermerc|atacad|hortifruti|mercearia|padaria|carrefour|assai|extra\b|arroz|feijao|leite/],
];

export function parseReceipt(text: string, ocrConfidence = 100): ReceiptResult {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const all = norm(text);
  const category = WORDS.map(([k, re]) => ({ k, n: (all.match(new RegExp(re, 'g')) ?? []).length })).filter((x) => x.n).sort((a, b) => b.n - a.n)[0]?.k ?? null;
  let subtotal = 0, discount = 0, extra = 0, paid = 0, change = 0;
  const cands: { label: string; cents: number; score: number }[] = [];
  lines.forEach((raw, i) => {
    const l = norm(raw).replace(/0(?=ta[l1i])/g, 'o');
    let vals = money(l);
    if (!vals.length && /total|a pagar|desconto|troco/.test(l) && lines[i + 1] && /^[r$\s\d.,]+$/i.test(lines[i + 1])) vals = money(lines[i + 1]);
    if (!vals.length) return;
    const v = vals[vals.length - 1];
    if (/tribut|imposto|icms|lei 12|fonte ibpt/.test(l)) return;
    if (/sub\s?-?\s?tota/.test(l)) { subtotal = v; cands.push({ label: 'Subtotal', cents: v, score: 1 }); return; }
    if (/desconto|abatimento/.test(l) && !/a pagar|com desconto/.test(l)) { discount += v; return; }
    if (/troco/.test(l)) { change = v; return; }
    if (/acrescimo|taxa de servico|servico|gorjeta|frete|couvert/.test(l) && !/total/.test(l)) { extra += v; return; }
    if (/(qtd|quantidade|itens|volumes).*tota|total (de )?(itens|volumes)/.test(l) && !/r\$/.test(l)) return;
    if (/a pagar|total final|total geral|total liquido|total com desconto/.test(l)) { cands.push({ label: raw.replace(/[\s:.R$\d,]+$/, '').slice(0, 30) || 'Valor a pagar', cents: v, score: 5 }); return; }
    if (/valor total|^total|total r\$|total\b/.test(l)) { cands.push({ label: raw.replace(/[\s:.R$\d,]+$/, '').slice(0, 30) || 'Total', cents: v, score: 4 }); return; }
    if (/dinheiro|cartao|credito|debito|pix|valor pago|recebido/.test(l)) { paid = v; cands.push({ label: 'Valor entregue', cents: v, score: 2 }); }
  });
  const candidates = [...new Map(cands.sort((a, b) => b.score - a.score).map((c) => [c.cents, { label: c.label, cents: c.cents }])).values()].filter((c) => c.cents > 0);
  if (!candidates.length) return { total: null, confidence: 'falhou', reason: 'Não encontrei o valor total nesta imagem. Preencha o valor à mão.', candidates: [], category };

  const strong = cands.filter((c) => c.score >= 4 && c.cents > 0);
  const best = strong[0] ?? cands.filter((c) => c.cents > 0)[0];
  const closes = subtotal > 0 && subtotal - discount + extra === best.cents;
  const paidOk = paid > 0 && paid - change === best.cents;
  const others = strong.filter((c) => c.cents !== best.cents);
  const doubt = (reason: string): ReceiptResult => ({ total: best.cents, confidence: 'duvida', reason, candidates, category });
  if (!strong.length) return doubt('Não achei uma linha de total final. O valor pode ser subtotal ou valor pago.');
  if (!closes && !paidOk && others.length) return doubt('A nota tem mais de um total. Confira qual foi o valor final.');
  if (!closes && !paidOk && (discount > 0 || extra > 0)) return doubt('Há desconto ou acréscimo e a conta não fecha com o total lido.');
  if (subtotal > 0 && !closes && subtotal !== best.cents) return doubt('O subtotal e o total não batem. Confira o valor final.');
  if (ocrConfidence < 60) return doubt('A imagem está pouco nítida. Confira o valor.');
  return { total: best.cents, confidence: 'alta', reason: closes ? 'Subtotal, descontos e total conferem.' : 'Total identificado na nota.', candidates, category };
}
