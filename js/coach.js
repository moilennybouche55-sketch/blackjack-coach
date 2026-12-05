// Le coach : note chaque décision et l'explique en français.
import { analyze, handInfo, insuranceInfo, D_BUST, D_BJ } from './engine.js';
import { lookupCell, recommend, cellId, cellCode, UPS } from './strategy.js';

export const LABEL = { hit: 'Tirer', stand: 'Rester', double: 'Doubler', split: 'Séparer', surrender: 'Abandonner' };
export const VERB = { hit: 'tirer', stand: 'rester', double: 'doubler', split: 'séparer', surrender: 'abandonner' };
const GERUND = { hit: 'En tirant', stand: 'En restant', double: 'En doublant', split: 'En séparant', surrender: 'En abandonnant' };

const NB = ' ';
export const pct = (x, d = 0) => (100 * x).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }) + NB + '%';
export const eur = (x, sign = false) => {
  const s = Math.abs(x).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + NB + '€';
  if (!sign) return (x < 0 ? '−' : '') + s;
  return (x > 0.0049 ? '+' : x < -0.0049 ? '−' : '') + s;
};
// Deux pourcentages lisibles côte à côte (une décimale si l'arrondi les confond)
const pair2 = (a, b) => (Math.round(a * 100) === Math.round(b * 100) ? [pct(a, 1), pct(b, 1)] : [pct(a), pct(b)]);

export const upLabel = u => (u === 1 ? 'As' : String(u));
export const upWithArticle = u => (u === 1 ? 'un As' : u === 8 ? 'un 8' : 'un ' + u);

export function handLabel(cards) {
  const { total, soft } = handInfo(cards);
  if (cards.length === 2 && cards[0] === cards[1]) return cards[0] === 1 ? 'Paire d’As' : `Paire de ${cards[0]}`;
  if (cards.length === 2 && total === 21) return 'Blackjack';
  const kind = soft ? 'souple' : 'dur';
  return `${total} ${kind}`;
}

export function rowLabel(type, row) {
  if (type === 'pair') return row === 1 ? 'Paire d’As' : `Paire de ${row}`;
  if (type === 'soft') return `${row} souple (As + ${row - 11})`;
  return `${row} dur`;
}

const CODE_TEXT = {
  H: 'tirer', S: 'rester', D: 'doubler (sinon tirer)', Ds: 'doubler (sinon rester)', P: 'séparer',
  R: 'abandonner (sinon tirer)', Rs: 'abandonner (sinon rester)', Rp: 'abandonner (sinon séparer)',
};

function rangeText(ups) {
  const idx = ups.map(u => UPS.indexOf(u)).sort((a, b) => a - b);
  const parts = [];
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
    const run = idx.slice(i, j + 1).map(k => upLabel(UPS[k]));
    if (run.length >= 3) parts.push(`${run[0]} à ${run[run.length - 1]}`);
    else parts.push(...run);
    i = j + 1;
  }
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join(', ') + ' et ' + parts[parts.length - 1];
}

export function rowSummary(chart, type, row) {
  const table = type === 'pair' ? chart.pair : type === 'soft' ? chart.soft : chart.hard;
  const cells = table[row];
  if (!cells) return '';
  const groups = new Map();
  for (const u of UPS) {
    const c = cellCode(cells[u]);
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(u);
  }
  const name = rowLabel(type, row);
  if (groups.size === 1) return `${name} : toujours ${CODE_TEXT[[...groups.keys()][0]]}.`;
  const bits = [...groups.entries()].map(([c, ups]) => `${CODE_TEXT[c]} contre ${rangeText(ups)}`);
  return `${name} : ${bits.join(', ')}.`;
}

// ---------- Évaluation d'une décision de jeu ----------
export function evaluate({ cards, up, legal, chosen, chart, rules, comp, bet = 10 }) {
  const an = analyze(cards, up, rules, { comp, legal });
  const look = lookupCell(chart, cards, up, legal);
  const rec = recommend(look.cell, legal);
  const exact = an.best;
  const ev = a => (an.acts[a] ? an.acts[a].ev : -Infinity);
  const loss = Math.max(0, ev(exact) - ev(chosen));
  let verdict;
  if (chosen === rec) verdict = 'bon';
  else if (chosen === exact || loss < 0.0005) verdict = 'subtil';
  else verdict = 'erreur';
  const severity = loss < 0.02 ? 'légère' : loss < 0.1 ? 'moyenne' : 'grosse';
  const res = {
    kind: 'play', cards: cards.slice(), up, an, look, rec, exact, chosen, verdict, severity, loss, bet,
    id: cellId(look.type, look.row, up), cat: look.type,
  };
  res.text = explain(res, chart);
  return res;
}

function titleFor(r) {
  if (r.verdict === 'bon') return 'Bon coup';
  if (r.verdict === 'subtil') return 'Bien vu, coup d’expert';
  return r.severity === 'grosse' ? 'Grosse erreur' : r.severity === 'moyenne' ? 'Erreur' : 'Petite erreur';
}

function actionSentence(a, o) {
  if (a === 'surrender') return 'En abandonnant, tu récupères la moitié de ta mise, à coup sûr.';
  const [w, l] = [pct(o.w), pct(o.l)];
  if (a === 'double') return `En doublant, tu gagnes ${w} du temps et tu perds ${l}, avec une mise double.`;
  if (a === 'split') return `En séparant, chaque main gagne ${pct(o.perHand.w)} du temps et perd ${pct(o.perHand.l)}.`;
  if (a === 'hit') return `En tirant (puis en jouant au mieux), tu gagnes ${w} du temps et tu perds ${l}.`;
  return `En restant, tu gagnes ${w} du temps et tu perds ${l}.`;
}

function explain(r, chart) {
  const { an, rec, chosen, verdict, bet } = r;
  const A = an.acts;
  const u = r.up;
  const up = upWithArticle(u);
  const t = an.total;
  const out = { title: titleFor(r), headline: '', compare: [], why: [], numbers: [], rule: '', cost: '', nuance: '' };
  const hand = handLabel(r.cards);

  if (verdict === 'bon') out.headline = `${LABEL[chosen]} est le bon choix avec ${hand.toLowerCase()} contre ${up}.`;
  else if (verdict === 'subtil') out.headline = `La stratégie de base dit ${VERB[rec]}, mais avec ces cartes précises ${VERB[chosen]} est au moins aussi bon.`;
  else out.headline = `Il fallait ${VERB[rec]}. Tu as choisi de ${VERB[chosen]}.`;

  // Comparaison chiffrée : ton choix et le bon coup, sinon les deux meilleures options
  let pairActs = verdict === 'erreur' ? [chosen, rec] : [chosen];
  if (pairActs.length === 1) {
    const others = Object.keys(A).filter(a => a !== chosen).sort((a, b) => A[b].ev - A[a].ev);
    if (others[0]) pairActs.push(others[0]);
  }
  if (pairActs.includes('hit') && pairActs.includes('stand')) {
    // Formulation directe : « si tu restes, tu perds X % ; si tu tires, Y % »
    const [ls, lh] = pair2(A.stand.l, A.hit.l);
    const [ws, wh] = pair2(A.stand.w, A.hit.w);
    out.compare.push(`Si tu restes, tu perds ${ls} du temps (tu gagnes ${ws}). Si tu tires, tu perds ${lh} (tu gagnes ${wh}${A.hit.p > 0.005 ? `, égalité ${pct(A.hit.p)}` : ''}).`);
  } else {
    for (const a of pairActs) out.compare.push(actionSentence(a, A[a]));
  }
  // Espérance en euros
  const evA = a => A[a].ev * bet;
  if (verdict === 'erreur') {
    const d = (A[rec].ev - A[chosen].ev) * bet;
    out.cost = `Sur une mise de ${eur(bet)}, ${VERB[rec]} rapporte en moyenne ${eur(evA(rec), true)} par main, contre ${eur(evA(chosen), true)} en choisissant de ${VERB[chosen]}. Ton choix coûte ${eur(d)} par main, soit ${eur(d * 100)} sur 100 mains comme celle-ci.`;
  } else {
    const second = pairActs[1];
    if (second) {
      const d = (A[chosen].ev - A[second].ev) * bet;
      out.cost = `Sur une mise de ${eur(bet)}, ce choix rapporte en moyenne ${eur(evA(chosen), true)} par main, ${eur(Math.abs(d))} de mieux que ${VERB[second]}.`;
    }
  }

  // Chiffres clés
  out.numbers.push({ label: 'Le croupier saute', value: pct(an.dealerBust) });
  if (!an.soft && t >= 12 && t < 21 && (t <= 16 || rec === 'hit' || chosen === 'hit')) out.numbers.push({ label: 'Tu sautes si tu tires', value: pct(an.bustIfHit) });
  if (rec === 'double' || chosen === 'double' || (t >= 9 && t <= 11 && !an.soft)) out.numbers.push({ label: 'Cartes valant 10', value: pct(an.tenShare) });
  out.numbers.push({ label: 'Croupier entre 17 et 21', value: pct(1 - an.dealerBust - an.dealer[D_BJ]) });

  out.why = reasons(r);
  out.short = shortReason(r);
  const look = r.look;
  if (look.row !== 21) out.rule = rowSummary(chart, look.type, look.row);
  if (r.cards.length > 2 && (look.cell.best === 'double' || look.cell.best === 'surrender') && rec !== look.cell.best)
    out.rule += ` Après une troisième carte, on ne peut plus ${VERB[look.cell.best]} : on applique l’action entre parenthèses.`;
  if (verdict === 'bon' && r.exact !== rec && A[r.exact].ev - A[rec].ev > 0.0005)
    out.nuance = `Subtilité : avec ces cartes exactes, ${VERB[r.exact]} serait très légèrement meilleur (+${pct(A[r.exact].ev - A[rec].ev, 1)} de la mise). La stratégie de base reste la référence à mémoriser.`;
  return out;
}

const weak = u => u >= 2 && u <= 6;

// Une seule phrase courte : l'idée à retenir.
function shortReason(r) {
  const { an, rec, look } = r;
  const u = r.up, t = an.total;
  const up = u === 1 ? 'un As' : `un ${u}`;
  const bustD = pct(an.dealerBust), made = pct(1 - an.dealerBust - an.dealer[D_BJ]);
  if (rec === 'surrender') return 'Même bien jouée, cette main perd plus de la moitié de la mise.';
  if (look.type === 'pair') {
    const p = r.cards[0];
    if (rec === 'split' && p === 1) return 'Deux As, ce sont deux chances de faire 21.';
    if (rec === 'split' && p === 8) return '16 est la pire main : on la coupe en deux 8.';
    if (p === 10) return `20 gagne déjà ${pct(an.acts.stand.w)} du temps.`;
    if (p === 5) return 'Deux 5 font 10 : on double, on ne sépare pas.';
    if (p === 9 && rec === 'stand' && u === 7) return 'Ton 18 bat déjà le 17 probable du croupier.';
    if (rec === 'split') return `Le croupier saute ${bustD} du temps : deux mains valent mieux qu’une.`;
    if (p === 9 && rec === 'stand') return `18 contre ${up} : séparer n’aide pas.`;
    return `Croupier fort : évite de créer deux mains faibles.`;
  }
  if (an.soft) {
    if (rec === 'double') return `Main souple, sans risque, contre un croupier faible : double.`;
    if (rec === 'hit' && t >= 18) return `${t} ne suffit pas contre ${up}. Et tu ne peux pas sauter.`;
    if (rec === 'hit') return 'Impossible de sauter : tire pour améliorer ta main.';
    return `${t} souple, c’est déjà une bonne main.`;
  }
  if (t <= 11) {
    if (rec === 'double') return `${pct(an.tenShare)} des cartes valent 10 : c’est le moment de miser plus.`;
    if (t >= 9) return 'Croupier trop fort pour doubler : tire simplement.';
    return 'Aucune carte ne peut te faire sauter.';
  }
  if (t >= 17) return `Tirer te ferait sauter ${pct(an.bustIfHit)} du temps.`;
  if (rec === 'stand' && weak(u)) return `Avec ${up}, le croupier saute ${bustD} du temps. Laisse-le tirer.`;
  if (rec === 'hit' && weak(u)) return 'Seules les cartes de valeur 10 te font sauter.';
  if (rec === 'hit') return `Avec ${up}, le croupier finit entre 17 et 21 dans ${made} des cas.`;
  return `Contre ${up}, rester perd un peu moins.`;
}

function reasons(r) {
  const { an, rec, look } = r;
  const u = r.up, up = upWithArticle(u), t = an.total;
  const bustD = pct(an.dealerBust), bustP = pct(an.bustIfHit);
  const made = pct(1 - an.dealerBust - an.dealer[D_BJ]);
  const W = [];
  if (look.type === 'pair') {
    const p = r.cards[0];
    if (p === 1 && rec === 'split') W.push('On sépare toujours les As : chaque As redevient le début d’une main à 11, et presque un tiers des cartes valent 10.');
    else if (p === 8 && rec === 'split') W.push('16 est la pire main du jeu. En séparant, tu échanges un 16 contre deux mains qui démarrent à 8.');
    else if (p === 10) W.push(`20 gagne ${pct(an.acts.stand.w)} du temps. Séparer casserait une main presque gagnante pour deux mains incertaines.`);
    else if (p === 5) W.push('On ne sépare jamais les 5 : deux 5 font 10, un excellent total pour doubler.');
    else if (p === 9 && rec === 'stand') W.push(u === 7 ? 'Contre un 7, le croupier finit souvent à 17 : ton 18 le bat déjà.' : `Contre ${up}, 18 est un total correct et deux mains de 9 ne feraient pas mieux.`);
    else if (rec === 'split') W.push(`Contre ${up}, le croupier saute ${bustD} du temps : mieux vaut avoir deux mains en jeu qu’un seul total médiocre.`);
    else if (rec === 'hit' || rec === 'surrender') W.push(`Contre ${up}, séparer te ferait jouer deux mains faibles face à un croupier fort. Mieux vaut jouer ton total de ${t}.`);
    if (rec === 'surrender') W.push('Ici, même la meilleure façon de jouer perd plus de la moitié de la mise en moyenne : abandonner limite la casse.');
    return W;
  }
  if (an.soft) {
    W.push('Une main souple ne peut pas sauter sur la carte suivante : l’As repasse à 1 si besoin.');
    if (rec === 'double') W.push(`Contre ${up}, le croupier saute ${bustD} du temps : on en profite pour doubler une main qui ne risque rien.`);
    else if (rec === 'hit' && t >= 18) W.push(`${t} souple paraît bien, mais contre ${up} le croupier finit entre 17 et 21 dans ${made} des cas. Tirer ne coûte rien et améliore souvent ta main.`);
    else if (rec === 'hit') W.push(`Rester sur ${t} ne gagne presque jamais : le croupier finit toujours à 17 au minimum.`);
    else if (rec === 'stand') W.push(`${t} souple est déjà une main solide contre ${up}.`);
    return W;
  }
  if (t <= 11) {
    W.push(`Avec ${t}, aucune carte ne peut te faire sauter.`);
    if (rec === 'double') W.push(`${pct(an.tenShare)} des cartes valent 10 et t’amènent à ${t + 10}. Contre ${up}, c’est le moment de mettre plus d’argent sur la table.`);
    else if (t >= 9) W.push(`Contre ${up}, le croupier est trop fort pour doubler : il finit entre 17 et 21 dans ${made} des cas. En tirant, tu gardes le droit de reprendre une carte.`);
    return W;
  }
  if (t >= 17) {
    W.push(`Avec ${t}, tirer te fait sauter ${bustP} du temps. On reste sur 17 et plus.`);
    if (rec === 'surrender') W.push('Exception : contre un As qui tire sur 17 souple, abandonner perd un peu moins.');
    return W;
  }
  // 12 à 16 : mains raides
  if (rec === 'stand' && weak(u)) W.push(`Le croupier montre ${up} : il doit tirer et saute ${bustD} du temps. Toi, tu sauterais ${bustP} du temps en tirant. Laisse-le prendre le risque.`);
  else if (rec === 'hit' && weak(u)) W.push(`Avec 12, seules les cartes de valeur 10 te font sauter (${bustP}). Contre ${up}, le croupier saute moins souvent (${bustD}), donc tirer reste un peu meilleur.`);
  else if (rec === 'hit') W.push(`Avec ${up} visible, le croupier finit entre 17 et 21 dans ${made} des cas. Rester sur ${t} ne gagne que s’il saute (${bustD}). Tirer est risqué (${bustP} de sauter), mais c’est le moindre mal.`);
  else if (rec === 'surrender') W.push(`${t} contre ${up} est l’une des pires situations : même en jouant au mieux, tu perds ${pct(-Math.max(an.acts.hit?.ev ?? -1, an.acts.stand.ev))} de ta mise en moyenne. Abandonner limite la perte à 50${NB}%.`);
  else if (rec === 'stand') W.push(`Contre ${up}, rester est un peu moins mauvais que tirer.`);
  return W;
}

// ---------- Assurance / paiement égal ----------
export function evaluateInsurance({ comp, chosen, bet = 10, playerBJ = false, rules }) {
  const { p10, ev } = insuranceInfo(comp);
  let good, evTake, evNo;
  if (playerBJ) {
    evTake = 1; evNo = rules.bjPays * (1 - p10);
  } else {
    evTake = ev * 0.5; evNo = 0; // assurance = moitié de la mise
  }
  good = evTake > evNo ? 'yes' : 'no';
  const verdict = chosen === good ? 'bon' : 'erreur';
  const loss = Math.abs(evTake - evNo) * (chosen === good ? 0 : 1);
  const t = { title: verdict === 'bon' ? 'Bon coup' : 'Erreur', headline: '', compare: [], why: [], numbers: [], rule: '', cost: '', nuance: '' };
  const name = playerBJ ? 'le paiement égal' : 'l’assurance';
  t.headline = good === 'no' ? `Il fallait refuser ${name}.` : `Il fallait accepter ${name}.`;
  if (verdict === 'bon') t.headline = good === 'no' ? `Refuser ${name} est le bon choix.` : `Accepter ${name} est le bon choix ici.`;
  t.numbers.push({ label: 'Carte cachée de valeur 10', value: pct(p10, 1) });
  t.numbers.push({ label: 'Seuil de rentabilité', value: '33,3' + NB + '%' });
  if (playerBJ) {
    t.why.push(`Avec un blackjack contre un As, le paiement égal te garantit ${eur(bet)}. En refusant, tu touches ${eur(bet * rules.bjPays)} sauf si le croupier a aussi blackjack (${pct(p10)} des cas).`);
    t.why.push(`En moyenne, refuser rapporte ${eur(evNo * bet)} contre ${eur(bet)} en acceptant.`);
  } else {
    t.why.push(`L’assurance paie 2 pour 1 et ne gagne que si la carte cachée vaut 10. Il en reste ${pct(p10, 1)} dans le sabot : il en faudrait plus d’un tiers pour qu’elle soit rentable.`);
    t.why.push(`Chaque euro mis en assurance perd en moyenne ${eur(-ev)}. C’est un pari à part, pas une protection.`);
  }
  t.rule = 'Assurance : toujours refuser, sauf si tu comptes les cartes et que le compte réel est très élevé (+3 ou plus en Hi-Lo).';
  t.short = good === 'no'
    ? `Elle ne gagne que ${pct(p10)} du temps : il faudrait plus d’un tiers.`
    : 'Avec un blackjack payé 6 pour 5, le paiement égal rapporte plus.';
  return { kind: 'insurance', verdict, severity: loss > 0.1 ? 'moyenne' : 'légère', loss, chosen, rec: good, id: 'ins:' + (playerBJ ? 'bj' : 'std'), cat: 'insurance', text: t, p10, up: 1, bet, playerBJ, evTake, evNo };
}

export { cellCode };
