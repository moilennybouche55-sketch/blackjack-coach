// Vérifie que chaque situation de la grille produit une phrase courte propre.
import { DEFAULT_RULES, defaultLegal, freshShoe, removeCards } from '../js/engine.js';
import { buildChart, HARD_ROWS, SOFT_ROWS, PAIR_ROWS, UPS } from '../js/strategy.js';
import { evaluate, evaluateInsurance } from '../js/coach.js';

const rules = { ...DEFAULT_RULES, surrender: true };
const chart = await buildChart(rules);
const REPR = { 5: [2, 3], 6: [2, 4], 7: [2, 5], 8: [3, 5], 9: [4, 5], 10: [4, 6], 11: [5, 6] };
let n = 0, bad = [];
const check = (ev, tag) => {
  n++;
  const s = ev.text.short;
  if (!s || /undefined|NaN|null/.test(s) || s.length > 90) bad.push(`${tag}: ${s}`);
};
for (const [type, rows] of [['hard', HARD_ROWS], ['soft', SOFT_ROWS], ['pair', PAIR_ROWS]]) {
  for (const row of rows) for (const up of UPS) {
    const cards = type === 'pair' ? [row, row] : type === 'soft' ? [1, row - 11] : row <= 11 ? REPR[row] : row === 20 ? [10, 10] : [10, row - 10];
    const legal = defaultLegal(cards, rules, { hands: 1 });
    if (type !== 'pair') legal.delete('split');
    for (const chosen of legal) check(evaluate({ cards, up, legal, chosen, chart, rules, bet: 10 }), `${type} ${row} vs ${up} ${chosen}`);
  }
}
for (const playerBJ of [false, true]) for (const chosen of ['yes', 'no']) {
  const comp = removeCards(freshShoe(rules.decks), playerBJ ? [1, 10, 1] : [10, 6, 1]);
  check(evaluateInsurance({ comp, chosen, bet: 10, playerBJ, rules }), `ins ${playerBJ} ${chosen}`);
}
console.log(`${n} situations, ${bad.length} problème(s)`);
if (bad.length) { console.log(bad.slice(0, 20).join('\n')); process.exit(1); }
