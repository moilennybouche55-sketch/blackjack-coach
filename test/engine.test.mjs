import { DEFAULT_RULES, dealerDist, freshShoe, removeCards, analyze } from '../js/engine.js';
import { buildChart, UPS, HARD_ROWS, SOFT_ROWS, PAIR_ROWS, cellCode } from '../js/strategy.js';

const pct = x => (100 * x).toFixed(1) + '%';
const upName = u => (u === 1 ? 'A' : String(u));

function bustTable(rules) {
  const row = [];
  for (const up of UPS) {
    const d = dealerDist(up, removeCards(freshShoe(rules.decks), [up]), rules, false);
    row.push(upName(up) + ':' + pct(d[5]));
  }
  return row.join('  ');
}

function printChart(ch) {
  const head = '      ' + UPS.map(u => upName(u).padStart(3)).join('');
  console.log('DURES\n' + head);
  for (const T of HARD_ROWS) console.log(String(T).padStart(5) + ' ' + UPS.map(u => cellCode(ch.hard[T][u]).padStart(3)).join(''));
  console.log('SOUPLES\n' + head);
  for (const T of SOFT_ROWS) console.log(('A,' + (T - 11)).padStart(5) + ' ' + UPS.map(u => cellCode(ch.soft[T][u]).padStart(3)).join(''));
  console.log('PAIRES\n' + head);
  for (const r of PAIR_ROWS) console.log((upName(r) + ',' + upName(r)).padStart(5) + ' ' + UPS.map(u => cellCode(ch.pair[r][u]).padStart(3)).join(''));
  console.log('Avantage maison : ' + (100 * ch.houseEdge).toFixed(3) + '%');
}

const variants = {
  'US 6 jeux S17 DAS': { ...DEFAULT_RULES },
  'US 6 jeux H17 DAS + abandon': { ...DEFAULT_RULES, h17: true, surrender: true },
  'Europe 6 jeux S17 (sans carte cachée)': { ...DEFAULT_RULES, peek: false },
};

for (const [name, rules] of Object.entries(variants)) {
  console.log('\n===== ' + name + ' =====');
  console.log('Saut du croupier (non conditionné) : ' + bustTable(rules));
  const t0 = performance.now();
  const ch = await buildChart(rules);
  console.log('Calcul de la grille : ' + Math.round(performance.now() - t0) + ' ms');
  printChart(ch);
}

// Exemple concret : 16 (10,6) contre 10
const a = analyze([10, 6], 10, DEFAULT_RULES);
console.log('\n16 contre 10 :');
for (const [k, v] of Object.entries(a.acts)) console.log(' ', k.padEnd(9), 'gagne', pct(v.w), 'égalité', pct(v.p), 'perd', pct(v.l), 'EV', (100 * v.ev).toFixed(2) + '%');
console.log('  saut croupier', pct(a.dealerBust), ' saut si tire', pct(a.bustIfHit));
