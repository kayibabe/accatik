/**
 * Historical performance audit: settles every framework decision against the
 * archived final scores and summarises the shadow ledger.
 *
 *   node scripts/analyze-history.mjs
 *
 * Read-only: it never writes to data/. Outputs a text report to stdout.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const decisionsDir = join(root, 'data', 'framework-decisions');
const slatesDir = join(root, 'data', 'slates');
const ledgerPath = join(root, 'data', 'ledger', 'tickets.json');

// ---------- settlement ----------

function settle(selectionKey, score) {
  const h = score.home;
  const a = score.away;
  const total = h + a;
  switch (selectionKey) {
    case '1X2-H': return h > a ? 'Win' : 'Loss';
    case '1X2-A': return a > h ? 'Win' : 'Loss';
    case '1X2-D': return h === a ? 'Win' : 'Loss';
    case 'BTTS-YES': return h > 0 && a > 0 ? 'Win' : 'Loss';
    case 'BTTS-NO': return h > 0 && a > 0 ? 'Loss' : 'Win';
    case 'DC-1X': return h >= a ? 'Win' : 'Loss';
    case 'DC-X2': return a >= h ? 'Win' : 'Loss';
    case 'DC-HW': return h > a ? 'Win' : 'Loss';
    case 'DNB-H': return h > a ? 'Win' : h === a ? 'Void' : 'Loss';
    case 'DNB-A': return a > h ? 'Win' : h === a ? 'Void' : 'Loss';
    // Canonical DNB selection keys (DNB-1 = home, DNB-2 = away).
    case 'DNB-1': return h > a ? 'Win' : h === a ? 'Void' : 'Loss';
    case 'DNB-2': return a > h ? 'Win' : h === a ? 'Void' : 'Loss';
    case 'GOALS-O1.5': return total >= 2 ? 'Win' : 'Loss';
    case 'GOALS-U1.5': return total <= 1 ? 'Win' : 'Loss';
    case 'GOALS-O2.5': return total >= 3 ? 'Win' : 'Loss';
    case 'GOALS-U2.5': return total <= 2 ? 'Win' : 'Loss';
    default: return 'Unknown';
  }
}

// ---------- helpers ----------

const pct = (x, d = 1) => (x == null || Number.isNaN(x) ? '—' : (x * 100).toFixed(d) + '%');
const num = (x, d = 2) => (x == null || Number.isNaN(x) ? '—' : x.toFixed(d));
const sign = (x, d = 1) => (x == null || Number.isNaN(x) ? '—' : (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%');

function bucketize(rows, keyFn) {
  const map = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
}

function summarize(rows) {
  const decided = rows.filter((r) => r.outcome === 'Win' || r.outcome === 'Loss');
  const voids = rows.filter((r) => r.outcome === 'Void').length;
  const wins = decided.filter((r) => r.outcome === 'Win').length;
  const n = decided.length;
  const staked = n; // flat 1u per decided selection
  const ret = decided.reduce((s, r) => s + (r.outcome === 'Win' ? r.odds : 0), 0);
  const roi = n ? (ret - staked) / staked : null;
  const hit = n ? wins / n : null;
  const evSum = rows.reduce((s, r) => s + (r.ev ?? 0), 0);
  const evN = rows.filter((r) => r.ev != null).length;
  const brierModel = avg(rows.filter((r) => r.pModel != null).map((r) => (r.pModel - (r.outcome === 'Win' ? 1 : 0)) ** 2));
  const brierFair = avg(rows.filter((r) => r.pFair != null && (r.outcome === 'Win' || r.outcome === 'Loss')).map((r) => (r.pFair - (r.outcome === 'Win' ? 1 : 0)) ** 2));
  return { n: n + voids, decided: n, wins, voids, hit, roi, evSum, evN, brierModel, brierFair, profit: ret - staked };
}

function avg(xs) {
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}

function printSummary(label, s) {
  console.log(
    `${label.padEnd(42)} n=${String(s.n).padStart(5)} win=${pct(s.hit)} ROI=${sign(s.roi)} profit=${num(s.profit, 1)}u ` +
    `ΣEV=${s.evN ? sign(s.evSum / Math.max(s.evN, 1) , 1) + '/bet' : '—'} ` +
    `Brier(model)=${num(s.brierModel, 3)} Brier(book)=${num(s.brierFair, 3)}`
  );
}

// ---------- 1. framework decisions ----------

const decisionFiles = readdirSync(decisionsDir).filter((f) => f.endsWith('.json')).sort();
const rows = [];
const statusCounts = new Map();
const reasonCounts = new Map();
const unknownKeys = new Map();
let missingSlate = [];
let providerRows = [];

for (const file of decisionFiles) {
  const dateIso = file.replace('.json', '');
  const log = JSON.parse(readFileSync(join(decisionsDir, file), 'utf8'));
  const slatePath = join(slatesDir, `${dateIso}.json`);
  const fixtures = new Map();
  if (existsSync(slatePath)) {
    const slate = JSON.parse(readFileSync(slatePath, 'utf8'));
    for (const f of slate.fixtures) fixtures.set(f.id, f);
  } else {
    missingSlate.push(dateIso);
  }

  for (const d of log.decisions) {
    statusCounts.set(d.status, (statusCounts.get(d.status) ?? 0) + 1);
    for (const rc of d.reasonCodes) reasonCounts.set(rc, (reasonCounts.get(rc) ?? 0) + 1);

    const fx = fixtures.get(d.fixtureId);
    const score = fx?.score;
    const final = fx?.status === 'Finished' && score && typeof score.home === 'number' && typeof score.away === 'number';
    const outcome = final ? settle(d.selectionKey, score) : 'Open';

    if (outcome === 'Unknown') unknownKeys.set(d.selectionKey, (unknownKeys.get(d.selectionKey) ?? 0) + 1);

    rows.push({
      dateIso,
      fixtureId: d.fixtureId,
      market: d.selectionKey,
      status: d.status,
      reasons: d.reasonCodes,
      confidence: d.confidence,
      pModel: d.pModel,
      pFair: d.pFair,
      ev: d.ev,
      evStress: d.evStress,
      edge: d.edge,
      odds: d.odds,
      staked: d.staked,
      outcome,
      totalGoals: final ? score.home + score.away : null,
      competition: d.competition,
      lambdaHome: d.model?.lambdaHome ?? null,
      lambdaAway: d.model?.lambdaAway ?? null,
    });

    // provider 1X2 probabilities vs outcome (slate modelProbabilities are the
    // API-Football percentages, 0-100)
    if (fx?.modelProbabilities && final && (d.selectionKey === '1X2-H' || d.selectionKey === '1X2-A' || d.selectionKey === '1X2-D')) {
      const side = d.selectionKey === '1X2-H' ? 'home' : d.selectionKey === '1X2-A' ? 'away' : 'draw';
      const p = fx.modelProbabilities[side] / 100;
      if (typeof p === 'number' && p > 0) {
        providerRows.push({ p, outcome: settle(d.selectionKey, score) });
      }
    }
  }
}

console.log('==================== A. DECISION-LOG HEALTH ====================');
console.log(`decision files: ${decisionFiles.length} (${decisionFiles[0]} .. ${decisionFiles[decisionFiles.length - 1]})`);
console.log(`missing slates for: ${missingSlate.join(', ') || 'none'}`);
console.log('status counts:');
for (const [k, v] of [...statusCounts].sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(22)} ${v}`);
console.log('top reason codes:');
for (const [k, v] of [...reasonCounts].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${k.padEnd(28)} ${v}`);
if (unknownKeys.size) {
  console.log('UNSETTLED selection keys:');
  for (const [k, v] of unknownKeys) console.log(`  ${k} x${v}`);
}

const withModel = rows.filter((r) => r.pModel != null && r.odds > 1);
const settled = withModel.filter((r) => r.outcome === 'Win' || r.outcome === 'Loss' || r.outcome === 'Void');
console.log(`\ndecisions with model probability: ${withModel.length}; settled against a final score: ${settled.length}`);

console.log('\n==================== B. MODEL PERFORMANCE (flat 1u per selection) ====================');
printSummary('ALL settled model decisions', summarize(settled));

console.log('\n-- by framework status --');
for (const [k, group] of [...bucketize(settled, (r) => r.status)].sort((a, b) => b[1].length - a[1].length)) {
  printSummary(k, summarize(group));
}

console.log('\n-- by market --');
for (const [k, group] of [...bucketize(settled, (r) => r.market)].sort((a, b) => b[1].length - a[1].length)) {
  printSummary(k, summarize(group));
}

console.log('\n-- by confidence --');
for (const [k, group] of [...bucketize(settled, (r) => r.confidence ?? 'none')]) {
  printSummary(k, summarize(group));
}

console.log('\n-- by odds band --');
const oddsBand = (r) => (r.odds < 1.5 ? '<1.50' : r.odds < 2.5 ? '1.50-2.49' : r.odds < 4 ? '2.50-3.99' : '>=4.00');
for (const [k, group] of [...bucketize(settled, oddsBand)]) printSummary(k, summarize(group));

console.log('\n-- by model edge direction (pModel vs pFair) --');
printSummary('edge > 0 (model above book)', summarize(settled.filter((r) => r.edge > 0)));
printSummary('edge <= 0 (model at/below book)', summarize(settled.filter((r) => r.edge <= 0)));
printSummary('EV > 0 (model-priced value)', summarize(settled.filter((r) => r.ev > 0)));
printSummary('stressed EV > 0', summarize(settled.filter((r) => r.evStress > 0)));

console.log('\n-- staked decisions only --');
printSummary('staked = true', summarize(settled.filter((r) => r.staked)));

console.log('\n==================== C. CALIBRATION ====================');
function calibration(label, rowsIn, pKey) {
  const usable = rowsIn.filter((r) => r[pKey] != null && (r.outcome === 'Win' || r.outcome === 'Loss'));
  if (!usable.length) return;
  const bins = Array.from({ length: 10 }, () => ({ n: 0, pred: 0, obs: 0 }));
  for (const r of usable) {
    const b = Math.min(9, Math.floor(r[pKey] * 10));
    bins[b].n++;
    bins[b].pred += r[pKey];
    bins[b].obs += r.outcome === 'Win' ? 1 : 0;
  }
  console.log(`${label} (n=${usable.length}):`);
  bins.forEach((b, i) => {
    if (!b.n) return;
    const pred = b.pred / b.n;
    const obs = b.obs / b.n;
    console.log(`  [${(i * 10).toFixed(0)}-${(i * 10 + 10).toFixed(0)}%] n=${String(b.n).padStart(4)}  pred=${pct(pred)}  obs=${pct(obs)}  gap=${((obs - pred) * 100).toFixed(1)}pp`);
  });
}
calibration('pModel (framework)', settled, 'pModel');
calibration('pFair (de-vigged book)', settled, 'pFair');
if (providerRows.length) {
  const brier = avg(providerRows.map((r) => (r.p - (r.outcome === 'Win' ? 1 : 0)) ** 2));
  const hit = providerRows.filter((r) => r.outcome === 'Win').length / providerRows.length;
  console.log(`provider (API-Football 1X2): n=${providerRows.length} hit=${pct(hit)} Brier=${num(brier, 3)}`);
}

console.log('\n==================== D. GOAL MODEL (lambda vs actual goals) ====================');
const byFixture = new Map();
for (const r of settled) {
  if (r.lambdaHome == null || r.totalGoals == null) continue;
  const k = `${r.dateIso}:${r.fixtureId}`;
  if (!byFixture.has(k)) byFixture.set(k, r);
}
const goalRows = [...byFixture.values()];
if (goalRows.length) {
  const lambdaTotal = goalRows.map((r) => r.lambdaHome + r.lambdaAway);
  const actual = goalRows.map((r) => r.totalGoals);
  const bias = avg(lambdaTotal.map((l, i) => l - actual[i]));
  const mae = avg(lambdaTotal.map((l, i) => Math.abs(l - actual[i])));
  const over25 = goalRows.filter((r) => r.market === '1X2-H'); // one row per fixture
  console.log(`fixtures with lambda+result: ${goalRows.length}`);
  console.log(`mean lambda total=${num(avg(lambdaTotal))} vs actual=${num(avg(actual))} bias=${num(bias)} MAE=${num(mae)}`);
  // O2.5 calibration from lambda alone (independent of the market price)
  const poisson = (k, l) => Math.exp(-l) * l ** k / [1, 1, 2, 6, 24, 120, 720, 5040][Math.min(k, 7)];
  const pOver = (l) => 1 - [0, 1, 2].reduce((s, k) => s + poisson(k, l), 0);
  const bins = Array.from({ length: 10 }, () => ({ n: 0, pred: 0, obs: 0 }));
  for (const r of goalRows) {
    const p = pOver(r.lambdaHome + r.lambdaAway);
    const b = Math.min(9, Math.floor(p * 10));
    bins[b].n++;
    bins[b].pred += p;
    bins[b].obs += r.totalGoals >= 3 ? 1 : 0;
  }
  console.log('O2.5 calibration from lambda (deciles):');
  bins.forEach((b, i) => {
    if (!b.n) return;
    console.log(`  [${i * 10}-${i * 10 + 10}%] n=${String(b.n).padStart(4)} pred=${pct(b.pred / b.n)} obs=${pct(b.obs / b.n)}`);
  });
}

// ---------- 2. shadow ledger ----------

console.log('\n==================== E. SHADOW LEDGER (realized tickets) ====================');
const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
const tickets = ledger.tickets;
const decidedT = tickets.filter((t) => t.status === 'Win' || t.status === 'Lost');
const voidT = tickets.filter((t) => t.status === 'Void');
const openT = tickets.filter((t) => t.status !== 'Win' && t.status !== 'Lost' && t.status !== 'Void');
console.log(`tickets=${tickets.length} decided=${decidedT.length} void=${voidT.length} open/other=${openT.length}`);

function ticketSummary(list) {
  const wins = list.filter((t) => t.status === 'Win').length;
  const n = list.length;
  const staked = n;
  const ret = list.reduce((s, t) => s + (t.settledReturn ?? (t.status === 'Win' ? t.stake * t.totalOdds : 0)), 0);
  const clv = list.map((t) => t.clvPct).filter((x) => typeof x === 'number');
  const clvPos = clv.filter((x) => x > 0).length;
  return { n, wins, hit: n ? wins / n : null, roi: n ? (ret - staked) / staked : null, profit: ret - staked, clvAvg: avg(clv), clvN: clv.length, clvPos: clv.length ? clvPos / clv.length : null };
}
function printTickets(label, s) {
  console.log(
    `${label.padEnd(42)} n=${String(s.n).padStart(4)} win=${pct(s.hit)} ROI=${sign(s.roi)} profit=${num(s.profit, 1)}u ` +
    `CLV avg=${s.clvAvg == null ? '—' : sign(s.clvAvg / 100, 2)} pos=${pct(s.clvPos)} (n=${s.clvN})`
  );
}
printTickets('ALL decided tickets', ticketSummary(decidedT));
console.log('\n-- by kind --');
for (const [k, g] of bucketize(decidedT, (t) => t.kind)) printTickets(`kind: ${k}`, ticketSummary(g));
console.log('\n-- by strategy --');
for (const [k, g] of [...bucketize(decidedT, (t) => t.strategy ?? t.kind)].sort((a, b) => b[1].length - a[1].length)) printTickets(`strategy: ${k}`, ticketSummary(g));
console.log('\n-- by leg count --');
for (const [k, g] of [...bucketize(decidedT, (t) => String(t.legCount))].sort((a, b) => Number(a[0]) - Number(b[0]))) printTickets(`legs: ${k}`, ticketSummary(g));
console.log('\n-- by price quality --');
for (const [k, g] of bucketize(decidedT, (t) => t.priceQuality ?? 'unknown')) printTickets(`price: ${k}`, ticketSummary(g));
console.log('\n-- by month --');
for (const [k, g] of [...bucketize(decidedT, (t) => t.dateIso.slice(0, 7))].sort()) printTickets(`month: ${k}`, ticketSummary(g));

// per-strategy x leg matrix for win/loss pattern
console.log('\n-- win/loss sequence by strategy (last 20 decided) --');
for (const [k, g] of [...bucketize(decidedT, (t) => t.strategy ?? t.kind)].sort((a, b) => b[1].length - a[1].length).slice(0, 8)) {
  const seq = g.slice().sort((a, b) => a.dateIso.localeCompare(b.dateIso)).slice(-20).map((t) => (t.status === 'Win' ? 'W' : t.status === 'Lost' ? 'L' : 'V')).join('');
  console.log(`  ${k.padEnd(24)} ${seq}`);
}

// ---------- 3. significance & segment cuts ----------

console.log('\n==================== F. SEGMENTS & SIGNIFICANCE ====================');
function roiWithSe(list) {
  const n = list.length;
  if (!n) return null;
  const rets = list.map((t) => (t.status === 'Win' ? (t.settledReturn ?? t.stake * t.totalOdds) : 0) - t.stake);
  const m = rets.reduce((s, x) => s + x, 0) / n;
  const v = rets.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1 || 1);
  const se = Math.sqrt(v / n);
  return { n, roi: m, se, t: se > 0 ? m / se : null, profit: m * n };
}
function printSeg(label, list) {
  const s = roiWithSe(list);
  if (!s) return;
  const sig = s.t != null && Math.abs(s.t) >= 2 ? ' *significant*' : '';
  console.log(`${label.padEnd(46)} n=${String(s.n).padStart(4)} ROI=${sign(s.roi)} ±${(s.se * 100).toFixed(1)}pp t=${num(s.t)} profit=${num(s.profit, 1)}u${sig}`);
}
printSeg('legs 1-3', decidedT.filter((t) => t.legCount <= 3));
printSeg('legs 4+', decidedT.filter((t) => t.legCount >= 4));
printSeg('high-yield (excluded from legs 1-3 view)', decidedT.filter((t) => t.strategy === 'high-yield'));
printSeg('high-yield EXCLUDED, all others', decidedT.filter((t) => t.strategy !== 'high-yield'));
printSeg('goals strategy', decidedT.filter((t) => t.strategy === 'goals'));
printSeg('goals strategy, November only', decidedT.filter((t) => t.strategy === 'goals' && t.dateIso < '2026-12'));
printSeg('goals strategy, December only', decidedT.filter((t) => t.strategy === 'goals' && t.dateIso >= '2026-12'));
printSeg('favorites', decidedT.filter((t) => t.strategy === 'favorites'));
printSeg('balanced', decidedT.filter((t) => t.strategy === 'balanced'));
printSeg('probability', decidedT.filter((t) => t.strategy === 'probability'));
printSeg('shape tickets', decidedT.filter((t) => t.kind === 'shape'));
printSeg('all', decidedT);

console.log('\n-- goals strategy ticket odds --');
const goalsT = decidedT.filter((t) => t.strategy === 'goals');
console.log(`n=${goalsT.length} totalOdds: min=${num(Math.min(...goalsT.map((t) => t.totalOdds)))} median=${num(goalsT.map((t) => t.totalOdds).sort((a, b) => a - b)[Math.floor(goalsT.length / 2)])} max=${num(Math.max(...goalsT.map((t) => t.totalOdds)))}`);
console.log('biggest wins: ' + goalsT.filter((t) => t.status === 'Win').sort((a, b) => (b.settledReturn ?? 0) - (a.settledReturn ?? 0)).slice(0, 5).map((t) => `${t.dateIso} ${t.totalOdds}odds→${t.settledReturn}u`).join(' | '));

console.log('\n-- high-yield strategy detail --');
const hyT = decidedT.filter((t) => t.strategy === 'high-yield');
console.log(`n=${hyT.length} legs: ${[...bucketize(hyT, (t) => String(t.legCount))].map(([k, v]) => `${k}x${v.length}`).join(', ')} totalOdds median=${num(hyT.map((t) => t.totalOdds).sort((a, b) => a - b)[Math.floor(hyT.length / 2)])}`);

console.log('\n-- CLV by strategy (decided, with closing quote) --');
for (const [k, g] of [...bucketize(decidedT.filter((t) => typeof t.clvPct === 'number'), (t) => t.strategy ?? t.kind)].sort((a, b) => b[1].length - a[1].length)) {
  const clv = g.map((t) => t.clvPct);
  console.log(`  ${k.padEnd(24)} n=${String(g.length).padStart(3)} avg=${sign(avg(clv) / 100, 2)} pos=${pct(clv.filter((x) => x > 0).length / clv.length)}`);
}
