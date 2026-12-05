// Stratégie de base générée à partir du moteur, pour les règles choisies.
import { analyze, freshShoe, removeCards, defaultLegal, handInfo, countOf, dealerBJChance, isNatural } from './engine.js';

export const UPS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1];
export const HARD_ROWS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
export const SOFT_ROWS = [13, 14, 15, 16, 17, 18, 19, 20];
export const PAIR_ROWS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1];

export function rulesKey(r) {
  return [r.decks, r.h17 ? 'H' : 'S', r.das ? 'D' : 'n', r.doubleOn, r.surrender ? 'R' : 'n', r.peek ? 'P' : 'E', r.bjPays, r.maxHands].join('|');
}

const avgActs = (list) => {
  // list : [{weight, acts}]
  let W = 0; const out = {};
  for (const { weight, acts } of list) {
    W += weight;
    for (const a of Object.keys(acts)) {
      const o = out[a] || (out[a] = { w: 0, p: 0, l: 0, ev: 0 });
      o.w += weight * acts[a].w; o.p += weight * acts[a].p; o.l += weight * acts[a].l; o.ev += weight * acts[a].ev;
      if (acts[a].surrender) o.surrender = true;
    }
  }
  for (const a of Object.keys(out)) { out[a].w /= W; out[a].p /= W; out[a].l /= W; out[a].ev /= W; }
  return out;
};

function bestOf(acts, keys) {
  let b = null;
  for (const k of keys) if (acts[k] && (b === null || acts[k].ev > acts[b].ev + 1e-12)) b = k;
  return b;
}

export function makeCell(acts) {
  const keys = Object.keys(acts);
  const best = bestOf(acts, keys);
  const alt = bestOf(acts, keys.filter(k => k !== best));
  const multi = bestOf(acts, ['hit', 'stand']);
  return { best, alt, multi, acts };
}

export function cellCode(cell) {
  if (!cell) return '';
  switch (cell.best) {
    case 'hit': return 'H';
    case 'stand': return 'S';
    case 'double': return cell.multi === 'stand' ? 'Ds' : 'D';
    case 'split': return 'P';
    case 'surrender': return cell.alt === 'split' ? 'Rp' : cell.alt === 'stand' ? 'Rs' : 'R';
  }
  return '';
}

// Construit la grille en plusieurs étapes (une par carte visible) pour ne pas bloquer l'interface.
export async function buildChart(rules, onProgress) {
  const shoe = freshShoe(rules.decks);
  const N = countOf(shoe);
  const chart = { key: rulesKey(rules), hard: {}, soft: {}, pair: {}, houseEdge: 0 };
  for (const T of HARD_ROWS) chart.hard[T] = {};
  for (const T of [12, ...SOFT_ROWS]) chart.soft[T] = {};
  for (const r of PAIR_ROWS) chart.pair[r] = {};
  let edgeEV = 0;

  for (let ui = 0; ui < UPS.length; ui++) {
    const up = UPS[ui];
    const res = {}; // "a,b" -> analyse
    for (let a = 1; a <= 10; a++) {
      for (let b = a; b <= 10; b++) {
        if (a === 1 && b === 10) continue;
        const cards = [a, b];
        const legal = defaultLegal(cards, rules, { hands: 1 });
        res[a + ',' + b] = analyze(cards, up, rules, { legal });
      }
    }
    // Lignes dures (mains de 2 cartes sans As, hors paires si possible)
    for (const T of HARD_ROWS) {
      let list = [];
      for (let a = 2; a <= 10; a++) for (let b = a + 1; b <= 10; b++) if (a + b === T) list.push([a, b]);
      let usePair = false;
      if (!list.length) { list = [[T / 2, T / 2]]; usePair = true; }
      const items = list.map(([a, b]) => {
        const acts = { ...res[a + ',' + b].acts };
        if (usePair) delete acts.split;
        return { weight: (a === b ? shoe[a] * (shoe[a] - 1) : 2 * shoe[a] * shoe[b]), acts };
      });
      chart.hard[T][up] = makeCell(avgActs(items));
    }
    // Lignes souples : A,2 .. A,9 ; 12 souple = A,A sans séparer
    for (const T of SOFT_ROWS) chart.soft[T][up] = makeCell({ ...res['1,' + (T - 11)].acts });
    { const acts = { ...res['1,1'].acts }; delete acts.split; chart.soft[12][up] = makeCell(acts); }
    // Paires
    for (const r of PAIR_ROWS) chart.pair[r][up] = makeCell({ ...res[r + ',' + r].acts });

    // Avantage de la maison (stratégie dépendante de la composition à 2 cartes)
    for (let a = 1; a <= 10; a++) {
      for (let b = 1; b <= 10; b++) {
        const c1 = shoe.slice();
        const pa = c1[a] / N; c1[a]--;
        const pb = c1[b] / (N - 1); c1[b]--;
        const pu = c1[up] / (N - 2); c1[up]--;
        const P = pa * pb * pu;
        if (!P) continue;
        const pDBJ = dealerBJChance(up, c1);
        const natural = (a === 1 && b === 10) || (a === 10 && b === 1);
        let ev;
        if (natural) ev = (1 - pDBJ) * rules.bjPays;
        else {
          const an = res[Math.min(a, b) + ',' + Math.max(a, b)];
          const bestEV = an.acts[an.best].ev;
          ev = rules.peek ? pDBJ * -1 + (1 - pDBJ) * bestEV : bestEV;
        }
        edgeEV += P * ev;
      }
    }
    if (onProgress) onProgress((ui + 1) / UPS.length);
    await new Promise(r => setTimeout(r, 0));
  }
  chart.houseEdge = -edgeEV;
  return chart;
}

// Cellule de la grille correspondant à une main (n'importe quel nombre de cartes).
export function lookupCell(chart, cards, up, legal) {
  const { total, soft } = handInfo(cards);
  if (cards.length === 2 && cards[0] === cards[1] && legal.has('split')) {
    return { type: 'pair', row: cards[0], cell: chart.pair[cards[0]][up] };
  }
  if (total >= 21) return { type: soft ? 'soft' : 'hard', row: 21, cell: { best: 'stand', alt: 'stand', multi: 'stand', acts: {} } };
  if (soft) {
    const row = Math.max(12, total);
    return { type: 'soft', row, cell: chart.soft[row][up] };
  }
  const row = Math.max(5, total);
  return { type: 'hard', row, cell: chart.hard[row][up] };
}

export function recommend(cell, legal) {
  for (const a of [cell.best, cell.alt, cell.multi]) if (a && legal.has(a)) return a;
  return legal.has('hit') ? 'hit' : 'stand';
}

export function cellId(type, row, up) { return `${type}:${row}:${up}`; }
export { isNatural };
