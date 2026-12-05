// Sauvegarde locale : réglages, bankroll et statistiques.
import { DEFAULT_RULES } from './engine.js';

const KEY = 'bjcoach.v1';
export const START_BANKROLL = 1000;

export const DEFAULT_SETTINGS = {
  feedback: 'errors',   // 'errors' | 'all' | 'end'
  liveOdds: false,
  showCount: false,
  speed: 'normal',      // 'slow' | 'normal' | 'fast'
  drillFilter: 'tout',
  autoNext: false,
};

function emptyStats() {
  return {
    decisions: [],
    cells: {},
    hands: { n: 0, win: 0, lose: 0, push: 0, bj: 0, net: 0, wagered: 0, goodLost: 0 },
    bankHist: [],
    streak: 0, best: 0,
    count: { n: 0, ok: 0 },
    since: Date.now(),
  };
}

export function loadStore() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { data = null; }
  const s = data || {};
  return {
    rules: { ...DEFAULT_RULES, ...(s.rules || {}) },
    settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) },
    bankroll: typeof s.bankroll === 'number' ? s.bankroll : START_BANKROLL,
    lastBet: s.lastBet || 10,
    stats: { ...emptyStats(), ...(s.stats || {}) },
  };
}

let timer = null;
export function saveStore(store) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* stockage indisponible */ }
  }, 150);
}

export function resetStats(store) { store.stats = emptyStats(); saveStore(store); }

export function recordDecision(store, ev) {
  const st = store.stats;
  const ok = ev.verdict !== 'erreur';
  const rec = {
    t: Date.now(), src: ev.src, id: ev.id, cat: ev.cat, v: ev.verdict, sev: ev.severity,
    loss: +(ev.loss || 0).toFixed(5), ch: ev.chosen, rec: ev.rec, h: ev.hinted ? 1 : 0,
    ms: ev.ms || 0, cards: ev.cards || null, up: ev.up,
  };
  st.decisions.push(rec);
  if (st.decisions.length > 3000) st.decisions.splice(0, st.decisions.length - 3000);
  if (!ev.hinted) {
    const c = st.cells[ev.id] || (st.cells[ev.id] = { n: 0, ok: 0, loss: 0, wrong: {} });
    c.n++; if (ok) c.ok++; else { c.loss += ev.loss || 0; c.wrong[ev.chosen] = (c.wrong[ev.chosen] || 0) + 1; c.rec = ev.rec; }
    if (ok) { st.streak++; st.best = Math.max(st.best, st.streak); } else st.streak = 0;
  }
  saveStore(store);
}

export function recordHand(store, round, bankroll, allGood) {
  const h = store.stats.hands;
  h.n++;
  for (const r of round.results) {
    if (r.side) continue;
    if (r.outcome === 'win') h.win++;
    else if (r.outcome === 'bj') { h.bj++; h.win++; }
    else if (r.outcome === 'push') h.push++;
    else if (r.outcome === 'even') h.win++;
    else h.lose++;
  }
  h.net += round.net;
  h.wagered += round.hands.reduce((s, x) => s + x.bet, 0);
  if (allGood && round.net < 0) h.goodLost++;
  store.stats.bankHist.push(Math.round(bankroll * 100) / 100);
  if (store.stats.bankHist.length > 400) store.stats.bankHist.splice(0, store.stats.bankHist.length - 400);
  store.bankroll = bankroll;
  saveStore(store);
}

// ----- Agrégats pour l'écran de statistiques -----
export function summarize(store) {
  const ds = store.stats.decisions.filter(d => !d.h);
  const n = ds.length;
  const ok = ds.filter(d => d.v !== 'erreur').length;
  const byCat = {};
  for (const cat of ['hard', 'soft', 'pair', 'insurance']) {
    const xs = ds.filter(d => d.cat === cat);
    byCat[cat] = { n: xs.length, ok: xs.filter(d => d.v !== 'erreur').length };
  }
  const bySrc = {};
  for (const src of ['jeu', 'exo']) {
    const xs = ds.filter(d => d.src === src);
    bySrc[src] = { n: xs.length, ok: xs.filter(d => d.v !== 'erreur').length };
  }
  const lossSum = ds.reduce((s, d) => s + (d.v === 'erreur' ? d.loss : 0), 0);
  // Coût moyen des erreurs par main jouée (en % de la mise) : décisions en partie uniquement
  const gameDs = ds.filter(d => d.src === 'jeu');
  const gameLoss = gameDs.reduce((s, d) => s + (d.v === 'erreur' ? d.loss : 0), 0);
  const blocks = [];
  for (let i = 0; i + 20 <= n; i += 20) {
    const b = ds.slice(i, i + 20);
    blocks.push(b.filter(d => d.v !== 'erreur').length / 20);
  }
  const times = ds.filter(d => d.ms > 0 && d.ms < 60000).map(d => d.ms);
  const avgMs = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
  const worst = Object.entries(store.stats.cells)
    .filter(([, c]) => c.n - c.ok > 0)
    .map(([id, c]) => ({ id, ...c, err: c.n - c.ok }))
    .sort((a, b) => b.loss - a.loss || b.err - a.err)
    .slice(0, 8);
  return { n, ok, byCat, bySrc, lossSum, gameLoss, blocks, avgMs, worst, recent: ds.slice(-12).reverse() };
}
