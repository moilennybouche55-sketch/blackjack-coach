// Déroulement d'une partie : sabot, distribution, décisions, croupier, paiements.
import { freshShoe, handInfo, isNatural, defaultLegal, removeCards } from './engine.js';

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['s', 'h', 'd', 'c'];
export const rankValue = rk => (rk === 'A' ? 1 : ['J', 'Q', 'K', '10'].includes(rk) ? 10 : Number(rk));
export const hiLo = v => (v >= 2 && v <= 6 ? 1 : v === 1 || v === 10 ? -1 : 0);

function rnd(n) {
  if (globalThis.crypto && crypto.getRandomValues) {
    const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n;
  }
  return Math.floor(Math.random() * n);
}

export function makeCard(rk, s) { return { rk, s, v: rankValue(rk), id: Math.random().toString(36).slice(2) }; }

export class Shoe {
  constructor(decks) { this.decks = decks; this.shuffle(); }
  shuffle() {
    const cards = [];
    for (let d = 0; d < this.decks; d++) for (const s of SUITS) for (const rk of RANKS) cards.push(makeCard(rk, s));
    for (let i = cards.length - 1; i > 0; i--) { const j = rnd(i + 1); [cards[i], cards[j]] = [cards[j], cards[i]]; }
    this.cards = cards;
    this.total = cards.length;
    this.cut = Math.round(this.total * 0.25); // pénétration de 75 %
    this.running = 0;
  }
  draw() { if (!this.cards.length) this.shuffle(); return this.cards.pop(); }
  get remaining() { return this.cards.length; }
  get needsShuffle() { return this.cards.length <= this.cut; }
  get decksLeft() { return Math.max(0.5, this.cards.length / 52); }
  get trueCount() { return this.running / this.decksLeft; }
}

const vals = cards => cards.map(c => c.v);

export class Game {
  constructor(rules, bankroll) {
    this.rules = rules;
    this.bankroll = bankroll;
    this.shoe = new Shoe(rules.decks);
    this.round = null;
    this.phase = 'bet';
  }
  setRules(rules) { this.rules = rules; this.shoe = new Shoe(rules.decks); }

  seen(card) { this.shoe.running += hiLo(card.v); }

  visibleValues() {
    const r = this.round; if (!r) return [];
    const out = [];
    for (const h of r.hands) out.push(...vals(h.cards));
    if (r.dealer[0]) out.push(r.dealer[0].v);
    return out;
  }
  // Sabot « théorique » pour l'analyse : neuf, moins les cartes visibles de la main en cours.
  analysisComp() { return removeCards(freshShoe(this.rules.decks), this.visibleValues()); }

  legalFor(i) {
    const r = this.round, h = r.hands[i];
    const L = defaultLegal(vals(h.cards), this.rules, { afterSplit: h.fromSplit, hands: r.hands.length, splitAces: h.splitAces });
    if (this.bankroll < h.bet) { L.delete('double'); L.delete('split'); }
    return L;
  }

  // hooks : render(), wait(ms), decide(ctx) -> action, insurance(ctx) -> 'yes'|'no', shuffled()
  async playRound(bet, hooks) {
    const R = this.rules;
    if (this.shoe.needsShuffle) { this.shoe.shuffle(); hooks.shuffled && hooks.shuffled(); }
    this.bankroll -= bet;
    const r = this.round = {
      bet, dealer: [], holeHidden: false, hands: [{ cards: [], bet, done: false, fromSplit: false }],
      active: 0, insurance: 0, evenMoney: false, decisions: [], results: [], dealerBJ: false, over: false,
    };
    this.phase = 'deal';
    const give = async (target, faceDown = false) => {
      const c = this.shoe.draw();
      if (faceDown) { c.down = true; } else this.seen(c);
      target.push(c);
      hooks.render();
      await hooks.wait('deal');
      return c;
    };
    await give(r.hands[0].cards);
    await give(r.dealer);
    await give(r.hands[0].cards);
    if (R.peek) { await give(r.dealer, true); r.holeHidden = true; }

    const up = r.dealer[0].v;
    const p0 = r.hands[0];
    const playerBJ = isNatural(vals(p0.cards));

    // Assurance / paiement égal
    if (up === 1) {
      this.phase = 'insurance';
      hooks.render();
      const choice = await hooks.insurance({ playerBJ, comp: this.analysisComp(), bet });
      if (choice === 'yes') {
        if (playerBJ) { r.evenMoney = true; }
        else if (this.bankroll >= bet / 2) { r.insurance = bet / 2; this.bankroll -= bet / 2; }
      }
    }
    if (r.evenMoney) {
      p0.done = true;
      await this.revealHole(hooks);
      this.bankroll += 2 * bet;
      r.results = [{ outcome: 'even', net: bet }];
      return this.finish(hooks);
    }
    // Le croupier vérifie le blackjack (règles US)
    if (R.peek && (up === 1 || up === 10)) {
      const hole = r.dealer[1].v;
      if ((up === 1 && hole === 10) || (up === 10 && hole === 1)) {
        r.dealerBJ = true;
        await this.revealHole(hooks);
        if (playerBJ) { this.bankroll += bet; r.results = [{ outcome: 'push', net: 0 }]; }
        else r.results = [{ outcome: 'dealerbj', net: -bet }];
        this.settleInsurance();
        return this.finish(hooks);
      }
      if (r.insurance) hooks.note && hooks.note('Pas de blackjack pour le croupier : l’assurance est perdue.');
    }
    // Blackjack du joueur
    if (playerBJ) {
      p0.done = true; p0.natural = true;
      if (R.peek || (up !== 1 && up !== 10)) {
        await this.revealHole(hooks);
        if (!R.peek) { /* pas de carte cachée : rien à révéler */ }
        this.bankroll += bet + bet * R.bjPays;
        r.results = [{ outcome: 'bj', net: bet * R.bjPays }];
        return this.finish(hooks);
      }
    }

    // Décisions du joueur
    this.phase = 'play';
    for (let i = 0; i < r.hands.length; i++) {
      r.active = i;
      const h = r.hands[i];
      if (h.cards.length === 1) await give(h.cards);
      if (h.splitAces) { h.done = true; hooks.render(); continue; }
      while (!h.done) {
        const info = handInfo(vals(h.cards));
        if (info.total >= 21) { h.done = true; break; }
        const legal = this.legalFor(i);
        hooks.render();
        const action = await hooks.decide({ handIndex: i, hand: h, legal, cards: vals(h.cards), up, comp: this.analysisComp(), bet: h.bet });
        if (action === 'stand') { h.done = true; }
        else if (action === 'hit') { await give(h.cards); }
        else if (action === 'double') {
          this.bankroll -= h.bet; h.bet *= 2; h.doubled = true;
          await give(h.cards); h.done = true;
        } else if (action === 'split') {
          this.bankroll -= h.bet;
          const second = h.cards.pop();
          const nh = { cards: [second], bet: h.bet, done: false, fromSplit: true };
          h.fromSplit = true;
          if (second.v === 1) { h.splitAces = true; nh.splitAces = true; }
          r.hands.splice(i + 1, 0, nh);
          hooks.render();
          await hooks.wait('deal');
          await give(h.cards);
          if (h.splitAces) h.done = true;
        } else if (action === 'surrender') { h.done = true; h.surrendered = true; }
        hooks.render();
      }
    }

    // Tour du croupier
    this.phase = 'dealer';
    const live = r.hands.some(h => !h.surrendered && handInfo(vals(h.cards)).total <= 21 && !h.natural);
    const anyNaturalWaiting = r.hands.some(h => h.natural);
    if (R.peek) await this.revealHole(hooks);
    else if (live || anyNaturalWaiting) await give(r.dealer);
    const dv = () => handInfo(vals(r.dealer));
    if (!R.peek && r.dealer.length === 2 && dv().total === 21) r.dealerBJ = true;
    if (live && !r.dealerBJ) {
      while (true) {
        const d = dv();
        if (d.total > 21 || d.total > 17 || (d.total === 17 && !(d.soft && R.h17))) break;
        await give(r.dealer);
      }
    }

    // Paiements
    const d = dv();
    r.results = r.hands.map(h => {
      const p = handInfo(vals(h.cards));
      if (h.surrendered) { this.bankroll += h.bet / 2; return { outcome: 'surrender', net: -h.bet / 2 }; }
      if (h.natural) {
        if (r.dealerBJ) { this.bankroll += h.bet; return { outcome: 'push', net: 0 }; }
        this.bankroll += h.bet + h.bet * R.bjPays; return { outcome: 'bj', net: h.bet * R.bjPays };
      }
      if (p.total > 21) return { outcome: 'bust', net: -h.bet };
      if (r.dealerBJ) return { outcome: 'dealerbj', net: -h.bet };
      if (d.total > 21 || p.total > d.total) { this.bankroll += 2 * h.bet; return { outcome: 'win', net: h.bet }; }
      if (p.total === d.total) { this.bankroll += h.bet; return { outcome: 'push', net: 0 }; }
      return { outcome: 'lose', net: -h.bet };
    });
    this.settleInsurance();
    return this.finish(hooks);
  }

  settleInsurance() {
    const r = this.round;
    if (!r.insurance) return;
    if (r.dealerBJ) { this.bankroll += r.insurance * 3; r.results.push({ outcome: 'insurance', net: r.insurance * 2, side: true }); }
    else r.results.push({ outcome: 'insurance', net: -r.insurance, side: true });
  }

  async revealHole(hooks) {
    const r = this.round;
    if (!r.holeHidden) return;
    r.holeHidden = false;
    const c = r.dealer[1];
    c.down = false; this.seen(c);
    hooks.render();
    await hooks.wait('deal');
  }

  finish(hooks) {
    const r = this.round;
    r.over = true;
    this.phase = 'done';
    r.net = r.results.reduce((s, x) => s + x.net, 0);
    hooks.render();
    return r;
  }
}
