// Blackjack Coach : interface.
import { DEFAULT_RULES, analyze, handInfo, dealerDist, freshShoe, removeCards, defaultLegal, D_BUST } from './engine.js';
import { buildChart, rulesKey, lookupCell, recommend, cellCode, UPS, HARD_ROWS, SOFT_ROWS, PAIR_ROWS } from './strategy.js';
import { evaluate, evaluateInsurance, LABEL, VERB, pct, eur, upLabel, handLabel, rowLabel, rowSummary } from './coach.js';
import { Game, makeCard, hiLo } from './game.js';
import { loadStore, saveStore, recordDecision, recordHand, summarize, resetStats, START_BANKROLL } from './store.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const store = loadStore();
const game = new Game(store.rules, store.bankroll);
let chart = null;
const SPEED = { slow: 680, normal: 420, fast: 190 };
const ACT_ORDER = ['hit', 'stand', 'double', 'split', 'surrender'];
const KEYS = { hit: 't', stand: 'r', double: 'd', split: 's', surrender: 'a' };
const ACT_COLOR = { hit: 'var(--act-hit)', stand: 'var(--act-stand)', double: 'var(--act-double)', split: 'var(--act-split)', surrender: 'var(--act-surrender)' };
const SUIT_NAME = { s: 'pique', h: 'cœur', d: 'carreau', c: 'trèfle' };
const RANK_NAME = { A: 'As', J: 'Valet', Q: 'Dame', K: 'Roi' };
const FACE = { J: 'V', Q: 'D', K: 'R' };
const money = x => eur(x).replace(',00', '');
const signedPct = x => (x > 0.0005 ? '+' : x < -0.0005 ? '−' : '') + Math.abs(100 * x).toLocaleString('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + ' %';

const ui = {
  running: false, waiting: null, pendingBet: store.lastBet || 10, hinted: false,
  lastEval: null, roundEvals: [], seen: new Set(), shownUp: new Set(), view: 'table',
};

// ---------- Cartes ----------
const cardName = c => `${RANK_NAME[c.rk] || c.rk} de ${SUIT_NAME[c.s]}`;
function cardHTML(c, animate = true) {
  let cls = '';
  if (animate && !ui.seen.has(c.id)) { cls = ' new'; ui.seen.add(c.id); }
  if (c.down) return `<div class="card back${cls}" aria-label="Carte cachée"></div>`;
  if (animate && ui.seen.has(c.id) && !ui.shownUp.has(c.id) && !cls) cls = ' flip';
  ui.shownUp.add(c.id);
  const red = c.s === 'h' || c.s === 'd';
  const lab = FACE[c.rk] || c.rk;
  const face = !!FACE[c.rk];
  const suit = `<svg><use href="#suit-${c.s}"/></svg>`;
  const center = face ? `<span class="big">${lab}</span><svg class="pip"><use href="#suit-${c.s}"/></svg>` : `<svg class="pip"><use href="#suit-${c.s}"/></svg>`;
  return `<div class="card${red ? ' red' : ''}${face ? ' face' : ''}${cls}" role="img" aria-label="${cardName(c)}"><span class="ix tl">${lab}${suit}</span>${center}<span class="ix br">${lab}${suit}</span></div>`;
}
function cardOf(v) {
  const suit = 'shdc'[Math.floor(Math.random() * 4)];
  const rk = v === 1 ? 'A' : v === 10 ? ['10', 'J', 'Q', 'K'][Math.floor(Math.random() * 4)] : String(v);
  return makeCard(rk, suit);
}
const vals = cards => cards.map(c => c.v);

// ---------- Grille de stratégie ----------
async function ensureChart() {
  const key = rulesKey(store.rules);
  if (chart && chart.key === key) return chart;
  try {
    const c = JSON.parse(localStorage.getItem('bjcoach.chart') || 'null');
    if (c && c.key === key) { chart = c; return chart; }
  } catch (e) { /* ignore */ }
  const busy = $('#busy');
  const timer = setTimeout(() => { busy.hidden = false; }, 120);
  chart = await buildChart(store.rules, p => { $('#busyBar').style.width = (p * 100).toFixed(0) + '%'; });
  clearTimeout(timer); busy.hidden = true;
  try { localStorage.setItem('bjcoach.chart', JSON.stringify(chart, (k, v) => (typeof v === 'number' ? +v.toFixed(5) : v))); } catch (e) { /* ignore */ }
  return chart;
}

// ---------- Navigation ----------
const VIEWS = ['table', 'exercices', 'strategie', 'stats', 'guide'];
function route() {
  const h = location.hash.slice(1);
  const v = VIEWS.includes(h) ? h : 'table';
  ui.view = v;
  for (const id of VIEWS) $('#view-' + id).hidden = id !== v;
  $$('.tabs a').forEach(a => { if (a.dataset.view === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (v !== 'exercices') stopCount();
  if (v === 'table') renderTable();
  if (v === 'exercices') renderDrill();
  if (v === 'strategie') renderChart();
  if (v === 'stats') renderStats();
  if (v === 'guide') renderGuide();
}

// ---------- Toast ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- Table ----------
function totalTag(cards, { dealerHidden = false, natural = false } = {}) {
  if (!cards.length) return '';
  if (dealerHidden) { const up = cards[0].v; return `<div class="total-tag">${up === 1 ? '11' : up}</div>`; }
  if (natural) return '<div class="total-tag bj">Blackjack</div>';
  const info = handInfo(vals(cards));
  if (info.total > 21) return `<div class="total-tag bust">${info.total} <small>sauté</small></div>`;
  return `<div class="total-tag">${info.total}${info.soft && info.total < 21 ? ' <small>souple</small>' : ''}</div>`;
}

const OUTCOME = {
  win: ['win', 'Gagné'], lose: ['lose', 'Perdu'], push: ['push', 'Égalité'], bj: ['win', 'Blackjack'],
  surrender: ['lose', 'Abandon'], bust: ['lose', 'Sauté'], dealerbj: ['lose', 'Blackjack croupier'], even: ['win', 'Paiement égal'],
};

function renderTable() {
  const r = game.round;
  $('#bankroll').textContent = money(game.bankroll);
  const cb = $('#countBox');
  cb.hidden = !store.settings.showCount;
  if (store.settings.showCount) {
    const rc = game.shoe.running, tc = game.shoe.trueCount;
    cb.innerHTML = `<span>Compte <b>${rc > 0 ? '+' : ''}${rc}</b></span><span>Réel <b>${tc > 0 ? '+' : ''}${tc.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</b></span>`;
  }
  $('#shoeFill').style.height = (100 * game.shoe.remaining / game.shoe.total).toFixed(1) + '%';

  const dealer = r ? r.dealer : [];
  $('#dealerHand').innerHTML = dealer.map(c => cardHTML(c)).join('');
  const dt = $('#dealerTotal');
  dt.hidden = !dealer.length;
  if (dealer.length) {
    const tmp = document.createElement('div');
    tmp.innerHTML = totalTag(dealer, { dealerHidden: r.holeHidden || dealer.length === 1, natural: r.dealerBJ && !r.holeHidden });
    const el = tmp.firstElementChild;
    dt.className = el.className; dt.innerHTML = el.innerHTML;
  }

  const ph = $('#playerHands');
  const hands = r ? r.hands : [];
  ph.dataset.n = hands.length;
  ph.innerHTML = hands.map((h, i) => {
    const active = game.phase === 'play' && r.active === i && hands.length > 1;
    const dim = game.phase === 'play' && hands.length > 1 && r.active !== i;
    const res = r.over && r.results[i] && !r.results[i].side ? r.results[i] : null;
    let resTag = '';
    if (res) {
      const [cls, lab] = OUTCOME[res.outcome] || ['push', ''];
      resTag = `<span class="res-tag ${cls}">${lab}${res.net ? ' ' + (res.net > 0 ? '+' : '−') + money(Math.abs(res.net)) : ''}</span>`;
    }
    const chips = chipStack(h.bet, true);
    return `<div class="phand${active ? ' active' : ''}${dim ? ' dim' : ''}">${resTag}<div class="hand${h.cards.length > 4 ? ' wide' : ''}">${h.cards.map(c => cardHTML(c)).join('')}</div>${totalTag(h.cards, { natural: !!h.natural || (isNat(h) && hands.length === 1) })}<div class="mini-chips">${chips}${money(h.bet)}</div></div>`;
  }).join('');

  $('#betSpot').hidden = ui.running || !!r;
  $('#betChips').innerHTML = chipPile(ui.pendingBet);
  $('#betAmount').textContent = money(ui.pendingBet);
  renderControls();
}
const isNat = h => h.cards.length === 2 && !h.fromSplit && handInfo(vals(h.cards)).total === 21;

function chipBreak(amount) {
  const out = []; let a = amount;
  for (const v of [100, 25, 10, 5]) while (a >= v && out.length < 8) { out.push(v); a -= v; }
  if (a > 0 && out.length < 8) out.push(5);
  return out;
}
function chipPile(amount) {
  return chipBreak(amount).map((v, i) => `<span class="chip" data-v="${v}" style="top:${-i * 5}px">${i === chipBreak(amount).length - 1 ? v : ''}</span>`).join('');
}
function chipStack(amount) {
  const v = chipBreak(amount)[0] || 5;
  return `<span class="chip sm" data-v="${v}"></span>`;
}

function renderControls() {
  const c = $('#controls');
  const w = ui.waiting;
  if (w && w.type === 'insurance') {
    const q = w.ctx.playerBJ ? `<b>Paiement égal ?</b>Tu as un blackjack et le croupier montre un As.` : `<b>Assurance ?</b>Le croupier montre un As. L’assurance coûte ${money(w.ctx.bet / 2)}.`;
    c.innerHTML = `<p class="prompt">${q}</p><div class="two"><button class="btn ghost" data-ins="yes" style="color:#f2e6cc">${w.ctx.playerBJ ? 'Prendre ' + money(w.ctx.bet) : 'Assurer'}</button><button class="btn" data-ins="no">${w.ctx.playerBJ ? 'Refuser' : 'Pas d’assurance'}</button></div>`;
    return;
  }
  if (ui.running) {
    const legal = w && w.type === 'decide' ? w.ctx.legal : new Set();
    let odds = null;
    if (w && w.type === 'decide' && store.settings.liveOdds && chart) {
      if (!w.an) w.an = analyze(w.ctx.cards, w.ctx.up, store.rules, { comp: w.ctx.comp, legal });
      odds = w.an.acts;
    }
    const acts = ACT_ORDER.filter(a => a !== 'surrender' || (store.rules.surrender && store.rules.peek));
    c.innerHTML = `<div class="acts">${acts.map(a => `<button class="act" data-a="${a}" ${legal.has(a) ? '' : 'disabled'}>${LABEL[a]}${odds && odds[a] ? `<small>${signedPct(odds[a].ev)}</small>` : `<small><kbd>${KEYS[a].toUpperCase()}</kbd></small>`}</button>`).join('')}<button class="act hintbtn" data-hint ${w && w.type === 'decide' ? '' : 'disabled'} aria-label="Indice"><svg><use href="#i-bulb"/></svg><small>Indice</small></button></div>`;
    return;
  }
  const bank = game.bankroll;
  if (bank < 5) {
    c.innerHTML = `<p class="prompt"><b>Bankroll à sec</b>C’est de l’argent fictif : recharge pour continuer à t’entraîner.</p><button class="btn" data-reload>Recharger ${money(START_BANKROLL)}</button>`;
    return;
  }
  c.innerHTML = `<div class="betrow">${[5, 10, 25, 100].map(v => `<button class="chip" data-v="${v}" data-chip="${v}" ${ui.pendingBet + v > Math.min(bank, 1000) ? 'disabled' : ''} aria-label="Ajouter ${v} €">${v}</button>`).join('')}</div>
    <div class="dealrow"><button class="btn ghost" data-clear style="color:#f2e6cc">Effacer</button><button class="btn" data-deal ${ui.pendingBet < 5 || ui.pendingBet > bank ? 'disabled' : ''}>Distribuer ${ui.pendingBet ? money(ui.pendingBet) : ''}</button></div>`;
}

$('#controls').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  const clearTable = () => { if (game.round && game.round.over) { game.round = null; $('#roundMsg').hidden = true; } };
  if (b.dataset.chip) { clearTable(); ui.pendingBet += +b.dataset.chip; renderTable(); }
  else if (b.hasAttribute('data-clear')) { clearTable(); ui.pendingBet = 0; renderTable(); }
  else if (b.hasAttribute('data-deal')) startRound();
  else if (b.hasAttribute('data-reload')) { game.bankroll = START_BANKROLL; store.bankroll = START_BANKROLL; ui.pendingBet = 10; saveStore(store); renderTable(); toast('Bankroll rechargée'); }
  else if (b.dataset.a) chooseAction(b.dataset.a);
  else if (b.hasAttribute('data-hint')) giveHint();
  else if (b.dataset.ins) chooseInsurance(b.dataset.ins);
});

function chooseAction(a) {
  const w = ui.waiting;
  if (!w || w.type !== 'decide' || !w.ctx.legal.has(a)) return;
  ui.waiting = null;
  w.resolve({ a, ms: performance.now() - w.t0 });
  renderControls();
}
function chooseInsurance(choice) {
  const w = ui.waiting;
  if (!w || w.type !== 'insurance') return;
  ui.waiting = null;
  w.resolve({ a: choice, ms: performance.now() - w.t0 });
  renderControls();
}
function giveHint() {
  const w = ui.waiting;
  if (!w || w.type !== 'decide' || !chart) return;
  const look = lookupCell(chart, w.ctx.cards, w.ctx.up, w.ctx.legal);
  const rec = recommend(look.cell, w.ctx.legal);
  ui.hinted = true;
  $$('#controls .act').forEach(b => b.classList.toggle('hint', b.dataset.a === rec));
  toast(`Indice : la stratégie de base dit ${VERB[rec]}`);
}

function waitFor(type, ctx) {
  ui.hinted = false;
  return new Promise(resolve => { ui.waiting = { type, ctx, resolve, t0: performance.now() }; renderControls(); });
}

const hooks = {
  render: renderTable,
  wait: () => sleep(SPEED[store.settings.speed] || 420),
  shuffled: () => toast('Nouveau sabot : les cartes sont mélangées'),
  note: msg => toast(msg),
  async insurance(ctx) {
    const { a, ms } = await waitFor('insurance', ctx);
    const ev = evaluateInsurance({ comp: ctx.comp, chosen: a, bet: ctx.bet, playerBJ: ctx.playerBJ, rules: store.rules });
    Object.assign(ev, { src: 'jeu', ms, playerCards: game.round.hands[0].cards.slice(), dealerUp: game.round.dealer[0], cards: vals(game.round.hands[0].cards) });
    return afterDecision(ev, a);
  },
  async decide(ctx) {
    const { a, ms } = await waitFor('decide', ctx);
    const ev = evaluate({ cards: ctx.cards, up: ctx.up, legal: ctx.legal, chosen: a, chart, rules: store.rules, comp: ctx.comp, bet: ctx.bet });
    Object.assign(ev, { src: 'jeu', ms, hinted: ui.hinted, playerCards: ctx.hand.cards.slice(), dealerUp: game.round.dealer[0] });
    return afterDecision(ev, a);
  },
};

async function afterDecision(ev, chosen) {
  recordDecision(store, ev);
  ui.roundEvals.push(ev);
  showCoach(ev);
  if (ev.verdict === 'erreur') { try { navigator.vibrate && navigator.vibrate(35); } catch (e) { /* ignore */ } }
  const mode = store.settings.feedback;
  if (mode === 'all' || (mode === 'errors' && ev.verdict === 'erreur')) {
    const res = await openAnalysisSheet(ev, { decision: true });
    if (res === 'fix') { ev.fixed = true; return ev.rec; }
  }
  return chosen;
}

function stripLine(ev) {
  return ev.text.short || ev.text.headline;
}
function recName(ev, a) { return a === 'yes' ? (ev.playerBJ ? 'prendre' : 'assurer') : a === 'no' ? 'refuser' : VERB[a]; }
function verdictTitle(ev) { return ev.verdict === 'erreur' ? `Il fallait ${recName(ev, ev.rec)}` : ev.verdict === 'subtil' ? 'Bien vu' : 'Bien joué'; }
function markHTML(v) {
  const icon = v === 'erreur' ? 'i-cross' : v === 'subtil' ? 'i-tilde' : 'i-check';
  return `<svg><use href="#${icon}"/></svg>`;
}
function showCoach(ev) {
  ui.lastEval = ev;
  const m = $('#stripMark');
  m.className = 'mark ' + ev.verdict; m.innerHTML = markHTML(ev.verdict);
  $('#stripTitle').textContent = verdictTitle(ev);
  $('#stripLine').textContent = stripLine(ev);
  const s = $('#coachStrip'); s.classList.remove('flash'); void s.offsetWidth; s.classList.add('flash');
  $('#panelBody').innerHTML = analysisHTML(ev);
  const log = $('#handLog');
  $('#logTitle').hidden = false;
  const li = document.createElement('li');
  li.innerHTML = `<button><span class="mark ${ev.verdict}">${markHTML(ev.verdict)}</span><span>${situationText(ev)} : ${choiceText(ev)}</span></button>`;
  li.querySelector('button').addEventListener('click', () => openAnalysisSheet(ev));
  log.appendChild(li);
}
function situationText(ev) {
  if (ev.kind === 'insurance') return ev.playerBJ ? 'Blackjack contre As' : 'Assurance contre As';
  return `${handLabel(ev.cards)} contre ${upLabel(ev.up)}`;
}
function choiceText(ev) {
  const name = a => recName(ev, a);
  return ev.verdict === 'erreur' ? `${name(ev.chosen)} → ${name(ev.rec)}` : name(ev.chosen);
}

$('#coachStrip').addEventListener('click', () => { if (ui.lastEval) openAnalysisSheet(ui.lastEval); else openSheet(introHTML()); });
function introHTML() {
  return `<h2 id="sheetTitle" class="sheet-h">Ton coach</h2><p>Après chaque coup, il te montre tes chances avec chaque choix.</p><div class="sheet-foot"><button class="btn" data-res="ok">Compris</button></div>`;
}

async function startRound() {
  if (ui.running) return;
  await ensureChart();
  const bet = ui.pendingBet;
  if (bet < 5 || bet > game.bankroll) { toast('Choisis une mise entre 5 € et ta bankroll'); return; }
  ui.running = true; ui.roundEvals = [];
  ui.seen = new Set(); ui.shownUp = new Set();
  $('#roundMsg').hidden = true;
  $('#handLog').innerHTML = ''; $('#logTitle').hidden = true;
  store.lastBet = bet;
  $('#betSpot').hidden = true;
  let r;
  try { r = await game.playRound(bet, hooks); }
  finally { ui.running = false; ui.waiting = null; }
  if (r) onRoundEnd(r);
}

function onRoundEnd(r) {
  const evs = ui.roundEvals;
  const good = evs.filter(e => e.verdict !== 'erreur').length;
  const allGood = evs.length > 0 && good === evs.length;
  recordHand(store, r, game.bankroll, allGood);
  if (ui.pendingBet > game.bankroll) ui.pendingBet = Math.max(0, Math.floor(game.bankroll / 5) * 5);
  const net = r.net;
  const main = r.results.filter(x => !x.side);
  let sub;
  if (main.length === 1) {
    const o = main[0].outcome;
    const d = handInfo(vals(r.dealer));
    sub = o === 'win' && d.total > 21 ? 'Le croupier saute' : (OUTCOME[o] || ['', ''])[1];
  } else {
    const won = main.filter(x => x.net > 0).length;
    sub = `${won} main${won > 1 ? 's' : ''} gagnée${won > 1 ? 's' : ''} sur ${main.length}`;
  }
  const msg = $('#roundMsg');
  msg.className = 'round-msg ' + (net > 0 ? 'up' : net < 0 ? 'down' : '');
  msg.innerHTML = `<b>${net > 0 ? '+' : net < 0 ? '−' : ''}${money(Math.abs(net))}</b><span>${sub}</span>`;
  msg.hidden = false;
  // Leçon de la main : la décision compte plus que le résultat
  let line = '';
  if (!evs.length) line = '';
  else {
    const errs = evs.filter(e => e.verdict === 'erreur');
    const fixedAll = errs.length > 0 && errs.every(e => e.fixed);
    line = `${good}/${evs.length} bons coups.`;
    if (fixedAll) line = errs.length > 1 ? 'Erreurs corrigées.' : 'Erreur corrigée.';
    else if (allGood && net < 0) line = 'Bien joué. Perdu : c’est la variance.';
    else if (!allGood && net > 0) line = 'Gagné, mais par chance.';
  }
  if (evs.length) {
    $('#stripTitle').textContent = allGood ? 'Main parfaite' : 'Main terminée';
    $('#stripLine').textContent = line;
    const m = $('#stripMark'); m.className = 'mark ' + (allGood ? 'bon' : 'erreur'); m.innerHTML = markHTML(allGood ? 'bon' : 'erreur');
  }
  renderTable();
  if (store.settings.feedback === 'end' && evs.length) openRoundSummary(evs, line);
}

function openRoundSummary(evs, line) {
  const items = evs.map((ev, i) => `<details ${ev.verdict === 'erreur' ? 'open' : ''} style="border-top:1px solid var(--line);padding:10px 0"><summary style="cursor:pointer;display:flex;gap:10px;align-items:center;list-style:none"><span class="mark ${ev.verdict}" style="width:28px;height:28px">${markHTML(ev.verdict)}</span><b>${situationText(ev)}</b><span class="muted">${choiceText(ev)}</span></summary>${analysisHTML(ev, { compact: true })}</details>`).join('');
  openSheet(`<h2 id="sheetTitle" class="sheet-h">Bilan de la main</h2><p class="muted">${line}</p>${items}<div class="sheet-foot"><button class="btn" data-res="ok">Continuer</button></div>`);
}

// ---------- Fiche d’analyse ----------
function miniCards(cards) { return `<span class="mini">${cards.map(c => cardHTML(c, false)).join('')}</span>`; }

// Fiche du coach : un titre, un schéma (deux barres), une phrase, la ligne de stratégie. Le reste est replié.
function cmpRows(ev, neutral) {
  if (ev.kind === 'insurance') {
    const p = ev.p10;
    const take = ev.playerBJ ? { w: 1, p: 0, l: 0 } : { w: p, p: 0, l: 1 - p };
    const no = ev.playerBJ ? { w: 1 - p, p, l: 0 } : { w: 0, p: 1, l: 0 };
    return [
      { key: 'yes', label: ev.playerBJ ? 'Prendre' : 'Assurer', color: 'var(--act-hit)', ...take, ev: ev.evTake },
      { key: 'no', label: 'Refuser', color: 'var(--act-stand)', ...no, ev: ev.evNo },
    ];
  }
  const A = ev.an.acts;
  const byEv = Object.keys(A).sort((a, b) => A[b].ev - A[a].ev);
  let keys;
  if (neutral) keys = byEv.slice(0, 2);
  else if (ev.verdict === 'erreur') keys = [ev.chosen, ev.rec];
  else keys = [ev.chosen, byEv.find(a => a !== ev.chosen)].filter(Boolean);
  return keys.map(a => {
    const o = A[a];
    if (a === 'surrender') return { key: a, label: LABEL[a], color: ACT_COLOR[a], w: 0, p: 0.5, l: 0.5, ev: o.ev, tag: '½ mise rendue' };
    const src = a === 'split' ? o.perHand : o;
    return { key: a, label: LABEL[a], color: ACT_COLOR[a], w: src.w, p: src.p, l: src.l, ev: o.ev, tag: a === 'double' ? 'mise ×2' : a === 'split' ? 'par main' : '' };
  });
}
function barHTML(r) {
  const seg = (cls, v) => `<i class="${cls}" style="width:${(v * 100).toFixed(1)}%">${v >= 0.13 ? `<span>${Math.round(v * 100)}\u202F%</span>` : ''}</i>`;
  return `<div class="cbar">${seg('w', r.w)}${seg('p', r.p)}${seg('l', r.l)}</div>`;
}
function stratStrip(ev, up) {
  const look = ev.look;
  if (!look || look.row === 21 || !chart) return '';
  const cells = chart[look.type][look.row];
  if (!cells) return '';
  const name = look.type === 'pair' ? `${upLabel(look.row)},${upLabel(look.row)}` : look.type === 'soft' ? `A,${look.row - 11}` : String(look.row);
  return `<div class="strip"><div class="strip-row">${UPS.map(u => { const code = cellCode(cells[u]); return `<span class="sq c-${code}${u === up ? ' on' : ''}"><em>${upLabel(u)}</em><b>${CODE_LABEL[code]}</b></span>`; }).join('')}</div><p class="cap">Avec ${name}, selon la carte du croupier</p></div>`;
}
function analysisHTML(ev, opts = {}) {
  const t = ev.text;
  const neutral = !!opts.neutral;
  const pc = ev.playerCards || ev.cards.map(cardOf);
  const du = ev.dealerUp || cardOf(ev.up);
  const title = opts.title || verdictTitle(ev);
  let html = `<div class="cc">`;
  if (!opts.compact) {
    html += `<header class="ch"><span class="mark ${neutral ? '' : ev.verdict}">${neutral ? '<svg><use href="#i-grid"/></svg>' : markHTML(ev.verdict)}</span><div><h3 id="sheetTitle">${title}</h3><div class="situ">${miniCards(pc)}<span>contre</span>${miniCards([du])}</div></div></header>`;
  }
  const rows = cmpRows(ev, neutral);
  html += `<div class="cmps">${rows.map(r => {
    const best = r.key === ev.rec, mine = !neutral && r.key === ev.chosen;
    return `<div class="cmp${best ? ' best' : ''}${mine && !best ? ' wrong' : ''}"><div class="cmp-top"><span class="pill" style="--c:${r.color}">${r.label}</span>${r.tag ? `<small>${r.tag}</small>` : ''}${mine ? '<small class="me">ton choix</small>' : ''}<b class="${r.ev < -0.0005 ? 'neg' : r.ev > 0.0005 ? 'pos' : ''}">${eur(r.ev * ev.bet, true)}</b>${best ? '<svg class="ok"><use href="#i-check"/></svg>' : ''}</div>${barHTML(r)}</div>`;
  }).join('')}<p class="cap"><i class="dot w"></i>gagne <i class="dot l"></i>perd<span>gain moyen pour ${money(ev.bet)}</span></p></div>`;
  if (t.short) html += `<p class="reason">${t.short}</p>`;
  if (ev.kind === 'play') html += stratStrip(ev, ev.up);
  if (opts.extra) html += opts.extra;
  html += `<details class="more"><summary>Tous les chiffres</summary>${detailsHTML(ev)}</details>`;
  return html + `</div>`;
}
function detailsHTML(ev) {
  const t = ev.text;
  let html = '';
  if (ev.kind === 'play') {
    const A = ev.an.acts;
    html += `<div class="bars">` + Object.keys(A).sort((a, b) => A[b].ev - A[a].ev).map(a => {
      const o = A[a], src = a === 'split' ? o.perHand : o;
      const sub = a === 'surrender' ? 'tu récupères la moitié de ta mise' : `${a === 'split' ? 'par main : ' : ''}gagne ${pct(src.w, 1)}, égalité ${pct(src.p, 1)}, perd ${pct(src.l, 1)}`;
      return `<div class="bar-row"><div class="nm"><i style="--c:${ACT_COLOR[a]}"></i>${LABEL[a]}</div><div class="ev ${o.ev < -0.0005 ? 'neg' : o.ev > 0.0005 ? 'pos' : ''}">${signedPct(o.ev)}</div><div class="sub">${sub}</div></div>`;
    }).join('') + `</div>`;
  }
  if (t.numbers.length) html += `<div class="nums">${t.numbers.map(n => `<div><b>${n.value}</b><span>${n.label}</span></div>`).join('')}</div>`;
  if (t.cost) html += `<p class="cost">${t.cost}</p>`;
  if (t.why.length) html += t.why.map(s => `<p class="cost">${s}</p>`).join('');
  if (t.nuance) html += `<p class="nuance">${t.nuance}</p>`;
  return html;
}

function openAnalysisSheet(ev, { decision = false } = {}) {
  let foot;
  if (decision && ev.verdict === 'erreur') {
    const n = recName(ev, ev.rec);
    foot = `<button class="btn" data-res="fix">${n[0].toUpperCase() + n.slice(1)}</button><button class="btn ghost" data-res="keep">Garder mon choix</button>`;
  } else foot = `<button class="btn" data-res="ok">Continuer</button>`;
  return openSheet(analysisHTML(ev) + `<div class="sheet-foot">${foot}</div>`);
}

let sheetResolve = null;
function openSheet(html) {
  if (sheetResolve) sheetResolve('close');
  const prev = document.activeElement;
  $('#sheetBody').innerHTML = html;
  $('#sheet').hidden = false; $('#scrim').hidden = false;
  $('#sheet').scrollTop = 0;
  setTimeout(() => { const f = $('#sheet .sheet-foot .btn:not(.ghost)') || $('#sheetClose'); f && f.focus({ preventScroll: true }); }, 60);
  return new Promise(res => {
    sheetResolve = v => {
      sheetResolve = null;
      $('#sheet').hidden = true; $('#scrim').hidden = true;
      if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true });
      res(v);
    };
  });
}
$('#sheet').addEventListener('click', e => { const b = e.target.closest('[data-res]'); if (b && sheetResolve) sheetResolve(b.dataset.res); });
$('#sheetClose').addEventListener('click', () => sheetResolve && sheetResolve('close'));
$('#scrim').addEventListener('click', () => sheetResolve && sheetResolve('close'));

// ---------- Exercices : stratégie ----------
const drill = { sit: null, ev: null, n: 0, ok: 0, streak: 0, t0: 0, mode: 'strat', forced: null };
const TRAPS = [
  ['hard', 12, 2], ['hard', 12, 3], ['hard', 12, 4], ['hard', 13, 2], ['hard', 16, 10], ['hard', 16, 7], ['hard', 15, 10],
  ['hard', 9, 2], ['hard', 9, 7], ['hard', 10, 10], ['hard', 11, 1], ['hard', 11, 10], ['hard', 8, 6],
  ['soft', 18, 2], ['soft', 18, 3], ['soft', 18, 9], ['soft', 18, 10], ['soft', 18, 1], ['soft', 17, 2], ['soft', 17, 7],
  ['soft', 13, 4], ['soft', 15, 4], ['soft', 19, 6], ['pair', 9, 7], ['pair', 9, 1], ['pair', 4, 5], ['pair', 2, 8],
  ['pair', 6, 7], ['pair', 7, 8], ['pair', 8, 10], ['pair', 8, 1], ['pair', 5, 9], ['pair', 1, 1], ['pair', 10, 6], ['ins', 0, 1],
];
const pick = a => a[Math.floor(Math.random() * a.length)];
function cellCards(type, row) {
  if (type === 'pair') return [row, row];
  if (type === 'soft') return [1, row - 11];
  const combos = [];
  for (let a = 2; a <= 10; a++) for (let b = a + 1; b <= 10; b++) if (a + b === row) combos.push([a, b]);
  const c = pick(combos);
  return Math.random() < 0.5 ? c : [c[1], c[0]];
}
function genSituation(filter) {
  let cell;
  const r = Math.random();
  if (drill.forced) { cell = drill.forced; drill.forced = null; }
  else if (filter === 'dur') cell = ['hard', 8 + Math.floor(Math.random() * 10), pick(UPS)];
  else if (filter === 'souple') cell = ['soft', pick(SOFT_ROWS), pick(UPS)];
  else if (filter === 'paire') cell = ['pair', pick(PAIR_ROWS), pick(UPS)];
  else if (filter === 'pieges') cell = pick(TRAPS);
  else if (filter === 'erreurs') {
    const cand = Object.entries(store.stats.cells).filter(([id, c]) => c.n - c.ok > 0);
    if (!cand.length) { toast('Pas encore d’erreur enregistrée : place aux pièges classiques'); cell = pick(TRAPS); }
    else {
      const ws = cand.map(([, c]) => (c.n - c.ok) / c.n + c.loss * 3 + 0.2);
      let x = Math.random() * ws.reduce((a, b) => a + b, 0), i = 0;
      while (x > ws[i] && i < ws.length - 1) { x -= ws[i]; i++; }
      const [type, row, up] = cand[i][0].split(':');
      cell = type === 'ins' ? ['ins', 0, 1] : [type, +row, +up];
    }
  } else {
    cell = r < 0.05 ? ['ins', 0, 1] : r < 0.5 ? ['hard', 5 + Math.floor(Math.random() * 15), pick(UPS)] : r < 0.75 ? ['soft', pick(SOFT_ROWS), pick(UPS)] : ['pair', pick(PAIR_ROWS), pick(UPS)];
  }
  const [type, row, up] = cell;
  if (type === 'ins') {
    const bj = Math.random() < 0.25;
    const cards = bj ? [1, 10] : cellCards('hard', 8 + Math.floor(Math.random() * 11));
    return { type: 'ins', cards: cards.map(cardOf), up: cardOf(1), playerBJ: bj };
  }
  if (type === 'hard' && row >= 20) return genSituation('dur');
  const cards = cellCards(type, row).map(cardOf);
  return { type: 'play', cards, up: cardOf(up), legal: defaultLegal(vals(cards), store.rules, { hands: 1 }) };
}

async function renderDrill() {
  $$('#drillMode button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === drill.mode)));
  $('#drillStrat').hidden = drill.mode !== 'strat';
  $('#drillCount').hidden = drill.mode !== 'count';
  if (drill.mode === 'count') { renderCountIdle(); return; }
  await ensureChart();
  $$('#drillFilters button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === store.settings.drillFilter)));
  if (!drill.sit) nextDrill(); else paintDrill();
}
function nextDrill() {
  drill.sit = genSituation(store.settings.drillFilter);
  drill.ev = null; drill.t0 = performance.now();
  paintDrill();
}
function paintDrill() {
  const s = drill.sit;
  const acc = drill.n ? Math.round(100 * drill.ok / drill.n) : null;
  $('#drillScore').innerHTML = `<span><b>${drill.ok}/${drill.n}</b>bonnes</span><span><b>${drill.streak}</b>de suite</span>${acc !== null ? `<span><b>${acc} %</b></span>` : ''}`;
  const info = handInfo(vals(s.cards));
  const label = s.type === 'ins' && s.playerBJ ? 'Blackjack' : handLabel(vals(s.cards));
  const ask = s.type === 'ins' ? (s.playerBJ ? 'Paiement égal ?' : 'Assurance ?') : `${label} contre ${upLabel(s.up.v)}`;
  $('#drillFelt').innerHTML = `<div class="side"><span>Croupier</span><div class="hand">${cardHTML(s.up, false)}</div></div><div class="vs">contre</div><div class="side"><span>Toi</span><div class="hand">${s.cards.map(c => cardHTML(c, false)).join('')}</div></div><div class="ask">${ask}</div>`;
  const done = !!drill.ev;
  if (s.type === 'ins') {
    $('#drillControls').innerHTML = `<div class="two"><button class="btn ghost" data-dins="yes" style="color:#f2e6cc" ${done ? 'disabled' : ''}>${s.playerBJ ? 'Prendre' : 'Assurer'}</button><button class="btn" data-dins="no" ${done ? 'disabled' : ''}>Refuser</button></div>`;
  } else {
    const acts = ACT_ORDER.filter(a => a !== 'surrender' || (store.rules.surrender && store.rules.peek));
    $('#drillControls').innerHTML = `<div class="acts">${acts.map(a => `<button class="act" data-da="${a}" ${!done && s.legal.has(a) ? '' : 'disabled'}>${LABEL[a]}<small><kbd>${KEYS[a].toUpperCase()}</kbd></small></button>`).join('')}</div>`;
  }
  if (done) {
    $('#drillResult').innerHTML = `<div class="paper">${analysisHTML(drill.ev)}<div class="next-row"><button class="btn" id="drillNext">Suivant</button></div></div>`;
    $('#drillNext').addEventListener('click', nextDrill);
  } else $('#drillResult').innerHTML = '';
}
function answerDrill(a) {
  const s = drill.sit;
  if (!s || drill.ev) return;
  const ms = performance.now() - drill.t0;
  let ev;
  if (s.type === 'ins') {
    const comp = removeCards(freshShoe(store.rules.decks), [...vals(s.cards), 1]);
    ev = evaluateInsurance({ comp, chosen: a, bet: 10, playerBJ: s.playerBJ, rules: store.rules });
    ev.cards = vals(s.cards);
  } else {
    if (!s.legal.has(a)) return;
    ev = evaluate({ cards: vals(s.cards), up: s.up.v, legal: s.legal, chosen: a, chart, rules: store.rules, bet: 10 });
  }
  Object.assign(ev, { src: 'exo', ms, playerCards: s.cards, dealerUp: s.up });
  recordDecision(store, ev);
  drill.ev = ev; drill.n++;
  if (ev.verdict !== 'erreur') { drill.ok++; drill.streak++; } else { drill.streak = 0; try { navigator.vibrate && navigator.vibrate(35); } catch (e) { /* ignore */ } }
  paintDrill();
  const res = $('#drillResult');
  if (res.scrollIntoView) res.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}
$('#drillControls').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.da) answerDrill(b.dataset.da);
  if (b.dataset.dins) answerDrill(b.dataset.dins);
});
$('#drillFilters').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  store.settings.drillFilter = b.dataset.f; saveStore(store);
  $$('#drillFilters button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  nextDrill();
});
$('#drillMode').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  drill.mode = b.dataset.mode; stopCount(); renderDrill();
});

// ---------- Exercices : comptage ----------
const cnt = { token: 0, cards: [], guess: 0, phase: 'idle' };
function stopCount() { cnt.token++; if (cnt.phase === 'run') cnt.phase = 'idle'; }
function renderCountIdle() {
  if (cnt.phase === 'run') return;
  if (cnt.phase === 'idle') {
    $('#countFelt').innerHTML = `<p class="hint">Prêt ?</p>`;
    $('#countControls').innerHTML = `<button class="btn" id="cntStart">Lancer les cartes</button>`;
    $('#countResult').innerHTML = '';
  }
}
async function runCount() {
  const token = ++cnt.token;
  const n = +$('#cntN').value, speed = +$('#cntSpeed').value;
  const deck = [];
  for (const s of 'shdc') for (const rk of ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']) deck.push(makeCard(rk, s));
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  cnt.cards = deck.slice(0, n); cnt.guess = 0; cnt.phase = 'run';
  $('#countControls').innerHTML = `<button class="btn ghost" id="cntStop" style="color:#f2e6cc">Arrêter</button>`;
  $('#countResult').innerHTML = '';
  for (let i = 0; i < cnt.cards.length; i++) {
    if (token !== cnt.token) return;
    ui.seen.delete(cnt.cards[i].id);
    $('#countFelt').innerHTML = `<div class="hand">${cardHTML(cnt.cards[i])}</div><span class="muted small" style="color:#c9d8cf">${i + 1} / ${cnt.cards.length}</span>`;
    await sleep(speed);
  }
  if (token !== cnt.token) return;
  cnt.phase = 'ask';
  $('#countFelt').innerHTML = `<p class="hint">Quel est le compte ?</p>`;
  paintStepper();
}
function paintStepper() {
  $('#countControls').innerHTML = `<div class="stepper"><button data-step="-1" aria-label="Moins un">−</button><output id="cntOut">${cnt.guess > 0 ? '+' : ''}${cnt.guess}</output><button data-step="1" aria-label="Plus un">+</button></div><button class="btn" id="cntCheck">Vérifier</button>`;
}
function checkCount() {
  const truth = cnt.cards.reduce((s, c) => s + hiLo(c.v), 0);
  const ok = truth === cnt.guess;
  store.stats.count.n++; if (ok) store.stats.count.ok++; saveStore(store);
  cnt.phase = 'idle';
  const list = cnt.cards.map(c => { const h = hiLo(c.v); return `<span>${FACE[c.rk] || c.rk}${{ s: '♠', h: '♥', d: '♦', c: '♣' }[c.s]} ${h > 0 ? '+1' : h < 0 ? '−1' : '0'}</span>`; }).join('');
  const sg = v => (v > 0 ? '+' : '') + v;
  $('#countResult').innerHTML = `<div class="paper"><div class="cc"><header class="ch"><span class="mark ${ok ? 'bon' : 'erreur'}">${markHTML(ok ? 'bon' : 'erreur')}</span><div><h3>${ok ? 'Exact' : `C’était ${sg(truth)}`}</h3>${ok ? '' : `<p class="muted small" style="margin:2px 0 0">Tu as dit ${sg(cnt.guess)}</p>`}</div></header><div class="count-list">${list}</div><p class="muted small">${store.stats.count.ok}/${store.stats.count.n} comptes exacts</p></div></div>`;
  $('#countControls').innerHTML = `<button class="btn" id="cntStart">Recommencer</button>`;
}
$('#countControls').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'cntStart') runCount();
  else if (b.id === 'cntStop') { stopCount(); cnt.phase = 'idle'; renderCountIdle(); }
  else if (b.dataset.step) { cnt.guess += +b.dataset.step; $('#cntOut').textContent = (cnt.guess > 0 ? '+' : '') + cnt.guess; }
  else if (b.id === 'cntCheck') checkCount();
});

// ---------- Grille ----------
let chartTab = 'hard';
const CODE_LABEL = { H: 'T', S: 'R', D: 'D', Ds: 'D<small>r</small>', P: 'S', R: 'Ab', Rs: 'Ab<small>r</small>', Rp: 'Ab<small>s</small>' };
function rulesShort(r) {
  return `${r.decks} jeu${r.decks > 1 ? 'x' : ''}, croupier ${r.h17 ? 'tire' : 'reste'} sur 17 souple${r.peek ? '' : ', européen'}${r.surrender && r.peek ? ', abandon' : ''}${r.bjPays === 1.5 ? '' : ', blackjack 6 pour 5'}`;
}
function cellAcc(ids) {
  let n = 0, ok = 0;
  for (const id of ids) { const c = store.stats.cells[id]; if (c) { n += c.n; ok += c.ok; } }
  return n ? { n, ok, acc: ok / n } : null;
}
async function renderChart() {
  await ensureChart();
  $('#rulesLine').textContent = rulesShort(store.rules);
  $$('#chartTabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === chartTab)));
  const mine = $('#chartMine').checked;
  const table = chart[chartTab];
  let rows = chartTab === 'hard' ? HARD_ROWS.map(r => [r]) : chartTab === 'soft' ? SOFT_ROWS.map(r => [r]) : PAIR_ROWS.map(r => [r]);
  if (chartTab === 'hard') { // fusionne les lignes identiques aux extrémités (5–8, 17–20)
    const sig = r => UPS.map(u => cellCode(table[r][u])).join();
    const merged = [];
    for (const [r] of rows) {
      const last = merged[merged.length - 1];
      if (last && sig(last[0]) === sig(r) && (r <= 8 || r >= 17)) last.push(r); else merged.push([r]);
    }
    rows = merged;
  }
  const rowName = g => chartTab === 'pair' ? `${upLabel(g[0])},${upLabel(g[0])}` : chartTab === 'soft' ? `A,${g[0] - 11}` : g.length > 1 ? `${g[0]}–${g[g.length - 1]}` : String(g[0]);
  let html = `<table class="chart${mine ? ' mine' : ''}"><caption>Carte visible du croupier</caption><thead><tr><th></th>${UPS.map(u => `<th scope="col">${upLabel(u)}</th>`).join('')}</tr></thead><tbody>`;
  for (const g of rows) {
    html += `<tr><th scope="row">${rowName(g)}</th>`;
    for (const u of UPS) {
      const code = cellCode(table[g[0]][u]);
      let style = '', cls = `c-${code}`;
      if (mine) {
        const a = cellAcc(g.map(r => `${chartTab}:${r}:${u}`));
        if (a) style = `style="background:hsl(${Math.round(a.acc * 130)} 62% 40%)"`; else cls += ' nodata';
      }
      html += `<td><button class="${cls}" ${style} data-cell="${chartTab}:${g[0]}:${u}" aria-label="${rowLabel(chartTab, g[0])} contre ${upLabel(u)}">${CODE_LABEL[code]}</button></td>`;
    }
    html += `</tr>`;
  }
  $('#chartWrap').innerHTML = html + `</tbody></table>`;
  const leg = [['H', 'T', 'Tirer'], ['S', 'R', 'Rester'], ['D', 'D', 'Doubler'], ['Ds', 'D<small>r</small>', 'Doubler, sinon rester'], ['P', 'S', 'Séparer']];
  if (store.rules.surrender && store.rules.peek) leg.push(['R', 'Ab', 'Abandonner'], ['Rs', 'Ab<small>r</small>', 'Ab., sinon rester'], ['Rp', 'Ab<small>s</small>', 'Ab., sinon séparer']);
  $('#chartLegend').innerHTML = mine
    ? `<span><i style="--bg:hsl(0 62% 40%)"></i>souvent faux</span><span><i style="--bg:hsl(65 62% 40%)"></i>moyen</span><span><i style="--bg:hsl(130 62% 40%)"></i>maîtrisé</span><span><i style="--bg:transparent;box-shadow:inset 0 0 0 1px var(--line)"></i>pas encore joué</span>`
    : leg.map(([c, l, t]) => `<span><i class="c-${c}">${l}</i>${t}</span>`).join('');
  $('#houseEdge').innerHTML = `Avantage de la maison si tu joues parfaitement : <b>${pct(chart.houseEdge, 2)}</b>`;
}
$('#chartTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; chartTab = b.dataset.t; renderChart(); });
$('#chartMine').addEventListener('change', renderChart);
$('#chartWrap').addEventListener('click', e => { const b = e.target.closest('[data-cell]'); if (b) openCellDetail(...b.dataset.cell.split(':')); });
$('#btnRules2').addEventListener('click', openSettings);

const REPR = { 5: [2, 3], 6: [2, 4], 7: [2, 5], 8: [3, 5], 9: [4, 5], 10: [4, 6], 11: [5, 6] };
function openCellDetail(type, row, up) {
  row = +row; up = +up;
  let cards = type === 'pair' ? [row, row] : type === 'soft' ? [1, row - 11] : row <= 11 ? REPR[row] : row === 20 ? [10, 10] : [10, row - 10];
  const legal = defaultLegal(cards, store.rules, { hands: 1 });
  if (type !== 'pair') legal.delete('split');
  const look = lookupCell(chart, cards, up, legal);
  const rec = recommend(look.cell, legal);
  const ev = evaluate({ cards, up, legal, chosen: rec, chart, rules: store.rules, bet: 10 });
  const a = cellAcc([`${type}:${row}:${up}`]);
  const extra = a ? `<p class="small muted" style="margin:14px 0 0">Toi ici : <b>${a.ok}/${a.n}</b></p>` : '';
  openSheet(analysisHTML(ev, { neutral: true, title: `${rowLabel(type, row)} contre ${upLabel(up)}`, extra })
    + `<div class="sheet-foot"><button class="btn" data-res="train">M’entraîner dessus</button></div>`).then(res => {
    if (res === 'train') { drill.forced = [type, row, up]; drill.mode = 'strat'; drill.sit = null; location.hash = 'exercices'; }
  });
}

// ---------- Statistiques ----------
function lineFig(values, { min = 0, max = 1, fmt = v => v, color = 'var(--good)', ref = null } = {}) {
  const id = 'f' + Math.random().toString(36).slice(2);
  requestAnimationFrame(() => {
    const host = document.getElementById(id); if (!host) return;
    const svg = host.querySelector('svg');
    const draw = () => {
      const W = svg.clientWidth, H = svg.clientHeight; if (!W) return;
      const padL = 44, padR = 8, padT = 10, padB = 18;
      const x = i => padL + (values.length < 2 ? 0 : i * (W - padL - padR) / (values.length - 1));
      const y = v => padT + (1 - (v - min) / (max - min || 1)) * (H - padT - padB);
      const ticks = [min, (min + max) / 2, max];
      let s = ticks.map(t => `<line x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join('');
      if (ref !== null) s += `<line x1="${padL}" x2="${W - padR}" y1="${y(ref)}" y2="${y(ref)}" stroke="var(--muted)" stroke-dasharray="4 4"/>`;
      const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      s += `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
      const last = values[values.length - 1];
      s += `<circle cx="${x(values.length - 1)}" cy="${y(last)}" r="4" fill="${color}"/>`;
      svg.innerHTML = s;
    };
    const ro = new ResizeObserver(draw); ro.observe(svg); draw();
  });
  return `<div class="fig" id="${id}"><svg role="img" aria-label="Courbe"></svg></div>`;
}
async function renderStats() {
  await ensureChart();
  const S = summarize(store);
  const H = store.stats.hands;
  const acc = S.n ? S.ok / S.n : null;
  const pc = (a, b) => (b ? pct(a / b) : '—');
  const costPerHand = H.n ? S.gameLoss / H.n : 0;
  const nm = a => (a === 'yes' ? 'assurer' : a === 'no' ? 'refuser' : VERB[a]);
  const sitName = (type, row, up) => type === 'ins' ? (row === 'bj' ? 'Paiement égal' : 'Assurance') : `${rowLabel(type, +row)} contre ${upLabel(+up)}`;
  let html = `<section class="paper sec"><h1>Stats</h1>`;
  if (!S.n) html += `<p class="empty">Rien pour l’instant.</p><div class="actions-row"><a class="btn" href="#table">Jouer</a><a class="btn ghost" href="#exercices">S’exercer</a></div></section>`;
  else {
    html += `<div class="hero-acc"><div class="big">${pct(acc)}</div><p>bons coups<br><span class="muted small">sur ${S.n} décisions</span></p></div>
    <div class="kpis k3"><div class="kpi"><b>${store.stats.streak}</b><span>de suite</span></div><div class="kpi"><b>${store.stats.best}</b><span>record</span></div><div class="kpi"><b>${money(S.lossSum * 10)}</b><span>perdus en erreurs</span></div></div>`;
    if (H.n >= 30) html += `<p class="small" style="margin:14px 0 0">La maison garde <b>${pct(chart.houseEdge + costPerHand, 2)}</b> sur tes mises (${pct(chart.houseEdge, 2)} en jouant parfaitement).</p>`;
    html += `</section>`;
    const cats = [['hard', 'Dures'], ['soft', 'Souples'], ['pair', 'Paires'], ['insurance', 'Assurance']];
    html += `<section class="paper sec"><h2>Par type</h2><div class="rows">${cats.map(([k, l]) => { const c = S.byCat[k]; const a = c.n ? c.ok / c.n : 0; return `<div class="row-bar"><span>${l}</span><span class="track"><i style="width:${(a * 100).toFixed(0)}%;${c.n && a < 0.8 ? 'background:var(--warn)' : ''}"></i></span><span class="v">${c.n ? pct(a) : '—'}</span></div>`; }).join('')}</div></section>`;
    if (S.blocks.length >= 2) html += `<section class="paper sec"><h2>Progression</h2>${lineFig(S.blocks.map(v => v), { min: Math.min(0.5, ...S.blocks), max: 1, fmt: v => pct(v) })}<p class="muted small">Par tranche de 20 décisions</p></section>`;
    if (S.worst.length) {
      html += `<section class="paper sec"><h2>À revoir</h2><ul class="list worst">${S.worst.slice(0, 5).map(w => {
        const [type, row, up] = w.id.split(':');
        const wrong = Object.entries(w.wrong).sort((a, b) => b[1] - a[1])[0];
        return `<li><span class="mark erreur">${markHTML('erreur')}</span><span>${sitName(type, row, up)}<small>${nm(wrong[0])} → ${nm(w.rec)}</small></span><span class="r">${w.ok}/${w.n}</span></li>`;
      }).join('')}</ul><div class="actions-row"><button class="btn" data-go="erreurs">M’entraîner dessus</button></div></section>`;
    }
  }
  html += `<section class="paper sec"><h2>À la table</h2>`;
  if (H.n) {
    html += `<div class="kpis k2"><div class="kpi"><b>${H.n}</b><span>mains</span></div><div class="kpi"><b>${pc(H.win, H.win + H.lose + H.push)}</b><span>gagnées</span></div><div class="kpi"><b>${(H.net >= 0 ? '+' : '−') + money(Math.abs(H.net))}</b><span>bilan</span></div><div class="kpi"><b>${money(game.bankroll)}</b><span>bankroll</span></div></div>`;
    if (store.stats.bankHist.length >= 2) { const b = store.stats.bankHist; html += lineFig(b, { min: Math.min(...b) - 10, max: Math.max(...b) + 10, fmt: v => Math.round(v) + ' €', color: 'var(--brass)' }); }
  } else html += `<p class="empty">Pas encore de main jouée.</p>`;
  html += `</section>`;
  html += `<section class="paper sec"><p class="small muted" style="margin:0 0 10px">Tout reste sur ce téléphone.</p><div class="actions-row"><button class="btn ghost" data-reset>Effacer les stats</button><button class="btn ghost" data-refill>Recharger la bankroll</button></div></section>`;
  $('#statsBody').innerHTML = html;
}
$('#statsBody').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.go) { store.settings.drillFilter = b.dataset.go; drill.mode = 'strat'; drill.sit = null; location.hash = 'exercices'; }
  if (b.hasAttribute('data-reset')) {
    const res = await openSheet(`<h2 id="sheetTitle" class="sheet-h">Effacer les stats ?</h2><p>Décisions, séries et résultats seront supprimés pour de bon. La bankroll ne change pas.</p><div class="sheet-foot"><button class="btn danger" data-res="yes">Effacer les stats</button><button class="btn ghost" data-res="no">Annuler</button></div>`);
    if (res === 'yes') { resetStats(store); renderStats(); toast('Statistiques effacées'); }
  }
  if (b.hasAttribute('data-refill')) { game.bankroll = START_BANKROLL; store.bankroll = START_BANKROLL; saveStore(store); renderStats(); toast('Bankroll rechargée'); }
});

// ---------- Guide ----------
function renderGuide() {
  const R = store.rules;
  const busts = UPS.map(u => ({ u, p: dealerDist(u, removeCards(freshShoe(R.decks), [u]), R, R.peek)[D_BUST] }));
  const maxP = Math.max(...busts.map(b => b.p));
  const acts = [['hit', 'Prendre une carte'], ['stand', 'Garder ton total'], ['double', 'Mise ×2, une seule carte'], ['split', 'Une paire devient deux mains'], ['surrender', 'Rendre la main, récupérer ½ mise']];
  $('#guideBody').innerHTML = `<div class="guide">
  <section class="paper sec"><h1>Guide</h1><p class="lede">Bats le croupier sans dépasser 21.</p>
    <div class="gx"><span><b>10</b>figures</span><span><b>1 ou 11</b>As</span><span><b>${R.bjPays === 1.5 ? '3 pour 2' : '6 pour 5'}</b>blackjack</span><span><b>17</b>le croupier ${R.h17 ? 'tire sur 17 souple' : 's’arrête'}</span></div></section>
  <section class="paper sec"><h2>Les actions</h2><div class="gacts">${acts.filter(([a]) => a !== 'surrender' || (R.surrender && R.peek)).map(([a, t]) => `<div><span class="pill" style="--c:${ACT_COLOR[a]}">${LABEL[a]}</span><span>${t}</span></div>`).join('')}</div></section>
  <section class="paper sec"><h2>Le croupier saute</h2>
    <div class="bust">${busts.map(b => `<div class="${b.u >= 2 && b.u <= 6 ? 'weak' : ''}"><b>${Math.round(b.p * 100)}</b><span class="col"><i style="height:${(100 * b.p / maxP).toFixed(0)}%"></i></span><span>${upLabel(b.u)}</span></div>`).join('')}</div>
    <p class="muted small">En %, selon sa carte visible. De 2 à 6, il est faible.</p></section>
  <section class="paper sec"><h2>Réflexes</h2><ul class="reflex">
    <li><b>12 à 16</b><span>reste contre 2 à 6, tire sinon</span></li>
    <li><b>17 et +</b><span>reste</span></li>
    <li><b>11</b><span>double</span></li>
    <li><b>A,A et 8,8</b><span>sépare toujours</span></li>
    <li><b>10,10 et 5,5</b><span>ne sépare jamais</span></li>
    <li><b>Assurance</b><span>refuse</span></li></ul>
    <p class="muted small">Tout le détail est dans Stratégie.</p></section>
  <section class="paper sec"><h2>Comptage Hi-Lo</h2><div class="hilo light"><span><b>+1</b>2 à 6</span><span><b>0</b>7 à 9</span><span><b>−1</b>10 à As</span></div>
    <p class="muted small">Compte haut : il reste des grosses cartes, bon pour toi.</p></section>
  <section class="paper sec"><p class="small muted" style="margin:0">Argent fictif. Le blackjack reste un jeu de hasard. Besoin d’aide : Joueurs Info Service, 09 74 75 13 13.</p></section>
  </div>`;
}

// ---------- Réglages ----------
const PRESETS = {
  standard: { label: 'Standard', rules: { ...DEFAULT_RULES } },
  vegas: { label: 'Las Vegas', rules: { ...DEFAULT_RULES, h17: true, surrender: true } },
  france: { label: 'Casino français', rules: { ...DEFAULT_RULES, peek: false, doubleOn: '9-11', surrender: false } },
};
function sel(name, value, options) {
  return `<select name="${name}">${options.map(([v, l]) => `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}
function settingsHTML() {
  const R = store.rules, S = store.settings;
  const lock = ui.running ? 'disabled' : '';
  return `<h2 id="sheetTitle" style="font-family:var(--serif);font-weight:400;margin:0 0 12px">Réglages</h2>
  <form class="form" id="setForm" onsubmit="return false">
    <fieldset ${lock}><legend>Règles du casino</legend>
      ${ui.running ? '<p class="small muted">Termine la main en cours pour changer les règles.</p>' : ''}
      <div class="presets">${Object.entries(PRESETS).map(([k, p]) => `<button type="button" data-preset="${k}">${p.label}</button>`).join('')}</div>
      <label class="field"><span>Nombre de jeux</span>${sel('decks', R.decks, [[1, '1'], [2, '2'], [4, '4'], [6, '6'], [8, '8']])}</label>
      <label class="field"><span>Le croupier sur 17 souple</span>${sel('h17', R.h17, [[false, 'Reste'], [true, 'Tire']])}</label>
      <label class="field"><span>Carte cachée<small>Le croupier vérifie le blackjack (style américain) ou non (style européen)</small></span>${sel('peek', R.peek, [[true, 'Vérifie'], [false, 'Européen']])}</label>
      <label class="field"><span>Doubler</span>${sel('doubleOn', R.doubleOn, [['any', 'Sur toute main'], ['9-11', 'Sur 9 à 11'], ['10-11', 'Sur 10 et 11']])}</label>
      <label class="field"><span>Doubler après séparation</span>${sel('das', R.das, [[true, 'Oui'], [false, 'Non']])}</label>
      <label class="field"><span>Abandon<small>Seulement avec vérification du blackjack</small></span>${sel('surrender', R.surrender, [[false, 'Non'], [true, 'Oui']])}</label>
      <label class="field"><span>Le blackjack paie</span>${sel('bjPays', R.bjPays, [[1.5, '3 pour 2'], [1.2, '6 pour 5']])}</label>
    </fieldset>
    <fieldset><legend>Coach</legend>
      <label class="field"><span>Pause d’explication</span>${sel('feedback', S.feedback, [['errors', 'Sur les erreurs'], ['all', 'Après chaque décision'], ['end', 'À la fin de la main']])}</label>
      <label class="field"><span>Probabilités en direct<small>Affiche le gain moyen sur chaque bouton avant de choisir</small></span>${sel('liveOdds', S.liveOdds, [[false, 'Non'], [true, 'Oui']])}</label>
      <label class="field"><span>Compte Hi-Lo à la table</span>${sel('showCount', S.showCount, [[false, 'Masqué'], [true, 'Affiché']])}</label>
      <label class="field"><span>Vitesse de distribution</span>${sel('speed', S.speed, [['slow', 'Lente'], ['normal', 'Normale'], ['fast', 'Rapide']])}</label>
    </fieldset>
  </form>
  <div class="sheet-foot"><button class="btn" data-res="ok">Fermer</button></div>`;
}
const RULE_KEYS = ['decks', 'h17', 'peek', 'doubleOn', 'das', 'surrender', 'bjPays'];
const parseVal = (k, v) => (['h17', 'peek', 'das', 'surrender', 'liveOdds', 'showCount'].includes(k) ? v === 'true' : ['decks', 'bjPays'].includes(k) ? Number(v) : v);
async function applyRules(newRules) {
  const decksChanged = newRules.decks !== store.rules.decks;
  store.rules = { ...store.rules, ...newRules };
  saveStore(store);
  game.rules = store.rules;
  if (decksChanged) game.setRules(store.rules);
  drill.sit = null;
  await ensureChart();
  printFelt();
}
function openSettings() {
  openSheet(settingsHTML()).then(() => route());
  bindSettings();
}
function bindSettings() {
  const form = $('#setForm');
  form.addEventListener('change', async e => {
    const k = e.target.name; const v = parseVal(k, e.target.value);
    if (RULE_KEYS.includes(k)) { await applyRules({ [k]: v }); toast('Règles mises à jour'); }
    else { store.settings[k] = v; saveStore(store); renderTable(); }
  });
  $$('[data-preset]', form).forEach(b => b.addEventListener('click', async () => {
    await applyRules(PRESETS[b.dataset.preset].rules);
    $('#sheetBody').innerHTML = settingsHTML();
    toast(`Règles : ${PRESETS[b.dataset.preset].label}`);
    bindSettings();
  }));
}
$('#btnSettings').addEventListener('click', openSettings);

function printFelt() {
  const R = store.rules;
  $('#printBJ').textContent = `LE BLACKJACK PAIE ${R.bjPays === 1.5 ? '3 POUR 2' : '6 POUR 5'}`;
}

// ---------- Clavier ----------
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (!$('#sheet').hidden) {
    if (k === 'escape') sheetResolve && sheetResolve('close');
    return;
  }
  if (e.target.closest('select, input, textarea')) return;
  const byKey = Object.fromEntries(Object.entries(KEYS).map(([a, key]) => [key, a]));
  if (ui.view === 'table') {
    if (byKey[k] && ui.waiting && ui.waiting.type === 'decide') { e.preventDefault(); chooseAction(byKey[k]); }
    else if (k === 'i') giveHint();
    else if ((k === 'enter' || k === ' ') && !ui.running && document.activeElement === document.body) { e.preventDefault(); startRound(); }
  } else if (ui.view === 'exercices' && drill.mode === 'strat') {
    if (!drill.ev && drill.sit && drill.sit.type === 'play' && byKey[k]) { e.preventDefault(); answerDrill(byKey[k]); }
    else if ((k === 'enter' || k === ' ') && drill.ev && (document.activeElement === document.body || document.activeElement.id === 'drillNext')) { e.preventDefault(); nextDrill(); }
  }
});

// ---------- Démarrage ----------
window.addEventListener('hashchange', route);
printFelt();
route();
ensureChart().then(() => { if (ui.view !== 'table') route(); });
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !location.search.includes('dev')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* hors PWA (aperçu) : pas de cache hors ligne */ });
}
