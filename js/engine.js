// Moteur de probabilités du blackjack.
// Cartes représentées par leur rang de valeur : 1 = As, 2..9, 10 = 10/V/D/R.
// Les calculs tiennent compte de la composition du sabot (retrait des cartes visibles).
// Approximation classique : les cartes tirées par le joueur ne sont pas retirées
// de la distribution du croupier, et le re-split n'est pas modélisé dans l'EV du split.

export const DEFAULT_RULES = {
  decks: 6,          // nombre de jeux dans le sabot
  h17: false,        // true : le croupier tire sur 17 souple
  das: true,         // doubler après séparation
  doubleOn: 'any',   // 'any' | '9-11' | '10-11'
  surrender: false,  // abandon tardif
  peek: true,        // true : le croupier vérifie le blackjack (US). false : pas de carte cachée (Europe)
  bjPays: 1.5,       // 1.5 = 3 pour 2, 1.2 = 6 pour 5
  maxHands: 4,       // nombre max de mains après séparations
};

export const ACTIONS = ['hit', 'stand', 'double', 'split', 'surrender'];

// Indices de la distribution du croupier
// 0..4 : finit à 17..21 ; 5 : saute ; 6 : blackjack
export const D_BUST = 5;
export const D_BJ = 6;

const ENC = (() => { const e = new Array(11).fill(0); let m = 1; for (let r = 1; r <= 10; r++) { e[r] = m; m *= 24; } return e; })();

export function freshShoe(decks) {
  const c = new Array(11).fill(0);
  for (let r = 1; r <= 9; r++) c[r] = 4 * decks;
  c[10] = 16 * decks;
  return c;
}

export function removeCards(comp, cards) {
  const c = comp.slice();
  for (const r of cards) if (c[r] > 0) c[r]--;
  return c;
}

export function countOf(comp) { let n = 0; for (let r = 1; r <= 10; r++) n += comp[r]; return n; }

export const value = (hard, aces) => (aces > 0 && hard + 10 <= 21 ? hard + 10 : hard);
export const isSoftHand = (hard, aces) => aces > 0 && hard + 10 <= 21;

export function handInfo(cards) {
  let hard = 0, aces = 0;
  for (const r of cards) { hard += r; if (r === 1) aces++; }
  return { hard, aces, total: value(hard, aces), soft: isSoftHand(hard, aces) };
}

export function isNatural(cards) {
  return cards.length === 2 && handInfo(cards).total === 21;
}

export function doubleAllowedByTotal(rules, cards) {
  if (rules.doubleOn === 'any') return true;
  const { total, soft } = handInfo(cards);
  if (soft) return false;
  if (rules.doubleOn === '9-11') return total >= 9 && total <= 11;
  return total >= 10 && total <= 11;
}

// Distribution finale du croupier, carte visible `up`, sabot `comp` (sans la carte visible).
// noBJ : la carte cachée est conditionnée à ne pas faire blackjack (le croupier a vérifié).
export function dealerDist(up, comp, rules, noBJ) {
  const c = comp.slice();
  let n = countOf(c);
  const memo = new Map();
  const h17 = rules.h17;
  let key = 0;
  const stand = [];
  for (let v = 17; v <= 21; v++) { const a = new Float64Array(7); a[v - 17] = 1; stand[v] = a; }
  const BUST = new Float64Array(7); BUST[D_BUST] = 1;
  const BJ = new Float64Array(7); BJ[D_BJ] = 1;

  function rec(hard, aces, nc) {
    const soft = aces > 0 && hard + 10 <= 21;
    const v = soft ? hard + 10 : hard;
    if (v > 21) return BUST;
    if (v >= 17 && !(v === 17 && soft && h17)) {
      if (v === 21 && nc === 2) return BJ;
      return stand[v];
    }
    const m = memo.get(key);
    if (m) return m;
    const res = new Float64Array(7);
    let exclude = 0, denom = n;
    if (nc === 1 && noBJ) {
      if (up === 1) exclude = 10; else if (up === 10) exclude = 1;
      if (exclude) denom = n - c[exclude];
    }
    for (let r = 1; r <= 10; r++) {
      if (r === exclude || c[r] === 0) continue;
      const p = c[r] / denom;
      c[r]--; n--; key += ENC[r];
      const sub = rec(hard + r, aces + (r === 1 ? 1 : 0), nc + 1);
      c[r]++; n++; key -= ENC[r];
      for (let i = 0; i < 7; i++) res[i] += p * sub[i];
    }
    memo.set(key, res);
    return res;
  }
  return Array.from(rec(up, up === 1 ? 1 : 0, 1));
}

function standOutcome(v, d) {
  let w = d[D_BUST], p = 0, l = d[D_BJ];
  for (let t = 17; t <= 21; t++) {
    const q = d[t - 17];
    if (v > t) w += q; else if (v === t) p += q; else l += q;
  }
  return { w, p, l, ev: w - l };
}

const LOSE = Object.freeze({ w: 0, p: 0, l: 1, ev: -1 });

// Solveur pour une main de départ donnée : tirages du joueur avec retrait des cartes.
function makeSolver(comp, dist) {
  const c = comp.slice();
  let n = countOf(c);
  let key = 0;
  const memo = new Map();
  const standTab = [];
  for (let v = 0; v <= 21; v++) standTab[v] = standOutcome(v, dist);

  function best(hard, aces) {
    const v = value(hard, aces);
    if (v > 21) return LOSE;
    if (v === 21) return standTab[21];
    const m = memo.get(key);
    if (m) return m;
    const s = standTab[v];
    const h = hit(hard, aces);
    const r = h.ev > s.ev ? h : s;
    memo.set(key, r);
    return r;
  }

  function hit(hard, aces) {
    let w = 0, p = 0, l = 0, bust = 0;
    for (let r = 1; r <= 10; r++) {
      if (c[r] === 0) continue;
      const q = c[r] / n;
      const nh = hard + r, na = aces + (r === 1 ? 1 : 0);
      if (value(nh, na) > 21) { l += q; bust += q; continue; }
      c[r]--; n--; key += ENC[r];
      const s = best(nh, na);
      c[r]++; n++; key -= ENC[r];
      w += q * s.w; p += q * s.p; l += q * s.l;
    }
    return { w, p, l, ev: w - l, bust };
  }

  function dbl(hard, aces) {
    let w = 0, p = 0, l = 0, bust = 0;
    for (let r = 1; r <= 10; r++) {
      if (c[r] === 0) continue;
      const q = c[r] / n;
      const v = value(hard + r, aces + (r === 1 ? 1 : 0));
      if (v > 21) { l += q; bust += q; continue; }
      const s = standTab[v];
      w += q * s.w; p += q * s.p; l += q * s.l;
    }
    return { w, p, l, ev: 2 * (w - l), bust };
  }

  // Main issue d'une séparation : on part d'une seule carte `r`.
  function splitHand(r, rules) {
    let w = 0, p = 0, l = 0, ev = 0;
    for (let x = 1; x <= 10; x++) {
      if (c[x] === 0) continue;
      const q = c[x] / n;
      c[x]--; n--; key += ENC[x];
      const hard = r + x, aces = (r === 1 ? 1 : 0) + (x === 1 ? 1 : 0);
      const v = value(hard, aces);
      let res;
      if (r === 1) {
        res = standTab[v]; // As séparés : une seule carte
      } else {
        res = standTab[v];
        if (v < 21) {
          const h = hit(hard, aces);
          if (h.ev > res.ev) res = h;
          if (rules.das && doubleAllowedByTotal(rules, [r, x])) {
            const d = dbl(hard, aces);
            if (d.ev > res.ev) res = d;
          }
        }
      }
      c[x]++; n++; key -= ENC[x];
      w += q * res.w; p += q * res.p; l += q * res.l; ev += q * res.ev;
    }
    return { w, p, l, ev };
  }

  function bustChance(hard, aces) {
    let b = 0;
    for (let r = 1; r <= 10; r++) if (c[r] && value(hard + r, aces + (r === 1 ? 1 : 0)) > 21) b += c[r] / n;
    return b;
  }

  return { best, hit, dbl, splitHand, bustChance, standTab };
}

// Analyse complète d'une décision.
// ctx : { comp, legal: Set d'actions autorisées }
export function analyze(cards, up, rules, ctx = {}) {
  const comp = ctx.comp || removeCards(freshShoe(rules.decks), [...cards, up]);
  const noBJ = rules.peek;
  const dist = dealerDist(up, comp, rules, noBJ);
  const { hard, aces, total, soft } = handInfo(cards);
  const legal = ctx.legal || defaultLegal(cards, rules, ctx);
  const s = makeSolver(comp, dist);
  const acts = {};
  acts.stand = s.standTab[Math.min(total, 21)];
  if (total > 21) acts.stand = LOSE;
  if (legal.has('hit')) acts.hit = s.hit(hard, aces);
  if (legal.has('double')) acts.double = s.dbl(hard, aces);
  if (legal.has('split')) {
    const sp = makeSolver(comp, dist);
    const h = sp.splitHand(cards[0], rules);
    acts.split = { w: h.w, p: h.p, l: h.l, ev: 2 * h.ev, perHand: h };
  }
  if (legal.has('surrender')) acts.surrender = { w: 0, p: 0, l: 0, ev: -0.5, surrender: true };
  let best = 'stand';
  for (const a of Object.keys(acts)) if (acts[a].ev > acts[best].ev + 1e-12) best = a;
  return {
    cards, up, total, soft, hard,
    dealer: dist,
    dealerBust: dist[D_BUST],
    bustIfHit: s.bustChance(hard, aces),
    acts, best, legal,
    tenShare: comp[10] / countOf(comp),
  };
}

export function defaultLegal(cards, rules, ctx = {}) {
  const L = new Set(['stand']);
  const { total } = handInfo(cards);
  if (total < 21) L.add('hit');
  const two = cards.length === 2;
  const afterSplit = !!ctx.afterSplit;
  if (two && total < 21 && doubleAllowedByTotal(rules, cards) && (!afterSplit || rules.das)) L.add('double');
  if (two && cards[0] === cards[1] && (ctx.hands || 1) < rules.maxHands && !(afterSplit && cards[0] === 1)) L.add('split');
  if (two && !afterSplit && rules.surrender && rules.peek) L.add('surrender');
  if (ctx.splitAces) { L.clear(); L.add('stand'); }
  return L;
}

// Assurance : rentable seulement si la proportion de 10 dépasse 1/3.
export function insuranceInfo(comp) {
  const p10 = comp[10] / countOf(comp);
  return { p10, ev: 3 * p10 - 1 };
}

// Probabilité que le croupier ait blackjack (carte cachée), sabot `comp` sans la carte visible.
export function dealerBJChance(up, comp) {
  const n = countOf(comp);
  if (up === 1) return comp[10] / n;
  if (up === 10) return comp[1] / n;
  return 0;
}
