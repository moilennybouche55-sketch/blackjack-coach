import { DEFAULT_RULES } from '../js/engine.js';
import { buildChart, lookupCell, recommend } from '../js/strategy.js';
import { evaluate, evaluateInsurance } from '../js/coach.js';
import { Game } from '../js/game.js';

for (const rules of [DEFAULT_RULES, { ...DEFAULT_RULES, peek: false, doubleOn: '9-11' }, { ...DEFAULT_RULES, h17: true, surrender: true, decks: 2 }]) {
  const chart = await buildChart(rules);
  const g = new Game(rules, 100000);
  let net = 0, start = g.bankroll, rounds = 3000, decisions = 0, errs = 0;
  const hooks = {
    render() {}, wait: async () => {}, shuffled() {}, note() {},
    insurance: async ({ playerBJ, comp, bet }) => {
      const e = evaluateInsurance({ comp, chosen: 'no', bet, playerBJ, rules });
      if (e.verdict !== 'bon') errs++;
      return 'no';
    },
    decide: async (ctx) => {
      const look = lookupCell(chart, ctx.cards, ctx.up, ctx.legal);
      const a = recommend(look.cell, ctx.legal);
      // de temps en temps, un mauvais coup pour tester le coach
      const chosen = Math.random() < 0.1 ? [...ctx.legal][Math.floor(Math.random() * ctx.legal.size)] : a;
      const ev = evaluate({ cards: ctx.cards, up: ctx.up, legal: ctx.legal, chosen, chart, rules, comp: ctx.comp, bet: ctx.bet });
      if (!ev.text.headline || !ev.text.rule) throw new Error('texte manquant ' + ev.id);
      decisions++;
      return chosen;
    },
  };
  const t0 = performance.now();
  for (let i = 0; i < rounds; i++) {
    const r = await g.playRound(10, hooks);
    net += r.net;
  }
  const drift = g.bankroll - start - net;
  console.log(rules.peek ? 'US' : 'EU', 'mains', rounds, 'décisions', decisions, 'résultat', net.toFixed(1), 'écart compta', drift.toFixed(6), Math.round(performance.now() - t0) + ' ms');
  if (Math.abs(drift) > 1e-6) throw new Error('Comptabilité incohérente');
}

// Exemples de textes du coach
const chart = await buildChart(DEFAULT_RULES);
const show = (cards, up, chosen) => {
  const legal = new Set(['hit', 'stand', 'double']);
  if (cards[0] === cards[1]) legal.add('split');
  const e = evaluate({ cards, up, legal, chosen, chart, rules: DEFAULT_RULES, bet: 10 });
  console.log('\n---', cards.join('+'), 'contre', up, '| choix :', chosen, '| verdict :', e.verdict, e.severity);
  const t = e.text;
  console.log(t.title + ' — ' + t.headline);
  t.compare.forEach(s => console.log('  ' + s));
  console.log('  ' + t.cost);
  t.why.forEach(s => console.log('  > ' + s));
  console.log('  À retenir : ' + t.rule);
  if (t.nuance) console.log('  ' + t.nuance);
  console.log('  ' + t.numbers.map(n => n.label + ' ' + n.value).join(' | '));
};
show([10, 6], 10, 'stand');
show([10, 6], 6, 'stand');
show([6, 5], 6, 'hit');
show([1, 7], 10, 'stand');
show([8, 8], 10, 'stand');
show([10, 2], 3, 'stand');
show([9, 9], 7, 'split');
const ins = evaluateInsurance({ comp: [0, 23, 24, 24, 24, 24, 24, 24, 24, 24, 94], chosen: 'yes', bet: 10, playerBJ: false, rules: DEFAULT_RULES });
console.log('\nAssurance :', ins.verdict, ins.text.headline, ins.text.why.join(' '));
