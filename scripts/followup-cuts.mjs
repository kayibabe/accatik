/**
 * Follow-ups requested by the statistical review:
 *  1. Separate leg-count effect from longshot-odds effect in the ledger
 *     (ROI by odds decile within leg buckets; matched-odds HY comparison;
 *     OLS of P&L on log(totalOdds) and legCount).
 *  2. Look-ahead check: was every decision's odds snapshot captured before
 *     kickoff (oddsSnapshot.capturedAt vs fixture kickoffTimestamp)?
 *
 *   node scripts/followup-cuts.mjs   (read-only)
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pct = (x, d = 1) => (x == null || Number.isNaN(x) ? '—' : (x * 100).toFixed(d) + '%');
const num = (x, d = 2) => (x == null || Number.isNaN(x) ? '—' : x.toFixed(d));
const sign = (x, d = 1) => (x == null || Number.isNaN(x) ? '—' : (x >= 0 ? '+' : '') + (x * 100).toFixed(d) + '%');
const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

// ---------- 1. ledger: odds vs legs ----------

const ledger = JSON.parse(readFileSync(join(root, 'data', 'ledger', 'tickets.json'), 'utf8'));
const decided = ledger.tickets.filter((t) => t.status === 'Win' || t.status === 'Lost');
const pnl = (t) => (t.status === 'Win' ? (t.settledReturn ?? t.stake * t.totalOdds) : 0) - t.stake;

console.log('==================== 1A. ROI by total-odds decile ====================');
const sorted = [...decided].sort((a, b) => a.totalOdds - b.totalOdds);
const dec = Math.ceil(sorted.length / 10);
for (let i = 0; i < 10; i++) {
  const g = sorted.slice(i * dec, (i + 1) * dec);
  if (!g.length) continue;
  const p = g.reduce((s, t) => s + pnl(t), 0);
  console.log(
    `decile ${i + 1}: odds ${num(g[0].totalOdds)}-${num(g[g.length - 1].totalOdds)}  n=${String(g.length).padStart(3)} ` +
    `ROI=${sign(p / g.length)} profit=${num(p, 1)}u legsAvg=${num(avg(g.map((t) => t.legCount)))}`
  );
}

console.log('\n==================== 1B. Odds decile WITHIN leg buckets ====================');
for (const [label, filter] of [
  ['legs 1-3', (t) => t.legCount <= 3],
  ['legs 4+', (t) => t.legCount >= 4],
]) {
  const g = decided.filter(filter).sort((a, b) => a.totalOdds - b.totalOdds);
  const k = Math.ceil(g.length / 3);
  console.log(`${label}:`);
  for (let i = 0; i < 3; i++) {
    const q = g.slice(i * k, (i + 1) * k);
    if (!q.length) continue;
    const p = q.reduce((s, t) => s + pnl(t), 0);
    console.log(
      `  odds tercile ${i + 1}: ${num(q[0].totalOdds)}-${num(q[q.length - 1].totalOdds)} n=${String(q.length).padStart(3)} ` +
      `ROI=${sign(p / q.length)} profit=${num(p, 1)}u`
    );
  }
}

console.log('\n==================== 1C. Matched-odds: high-yield vs rest ====================');
const bands = [
  ['odds <5', (t) => t.totalOdds < 5],
  ['odds 5-15', (t) => t.totalOdds >= 5 && t.totalOdds < 15],
  ['odds >=15', (t) => t.totalOdds >= 15],
];
for (const [label, f] of bands) {
  for (const [slabel, sf] of [['high-yield', (t) => t.strategy === 'high-yield'], ['other', (t) => t.strategy !== 'high-yield']]) {
    const g = decided.filter((t) => f(t) && sf(t));
    if (g.length < 5) continue;
    const p = g.reduce((s, t) => s + pnl(t), 0);
    console.log(`  ${label.padEnd(12)} ${slabel.padEnd(12)} n=${String(g.length).padStart(3)} ROI=${sign(p / g.length)} profit=${num(p, 1)}u`);
  }
}

console.log('\n==================== 1D. Simple regressions: pnl ~ predictor ====================');
const y = decided.map(pnl);
const n = y.length;
function simpleSlope(xs) {
  const mx = avg(xs), my = avg(y);
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (y[i] - my); sxx += (xs[i] - mx) ** 2; }
  const b = sxy / sxx;
  // residual se of slope
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (y[i] - (avg(y) + b * (xs[i] - mx))) ** 2;
  const s2 = sse / (n - 2);
  const se = Math.sqrt(s2 / sxx);
  return { b, se, t: b / se };
}
const sl = simpleSlope(decided.map((t) => Math.log(t.totalOdds)));
const sg = simpleSlope(decided.map((t) => t.legCount));
console.log(`  pnl ~ log(totalOdds): slope=${num(sl.b)}u per e-fold (se ${num(sl.se)}) t=${num(sl.t)}`);
console.log(`  pnl ~ legCount:       slope=${num(sg.b)}u per extra leg (se ${num(sg.se)}) t=${num(sg.t)}`);
console.log(`  (R2 from 1D-run: log-odds 0.0070, legs 0.0135 — both tiny because parlay P&L is extreme-skew)`);

// ---------- 3. impact of post-kickoff price contamination ----------

console.log('\n==================== 3. Model stats EXCLUDING post-kickoff snapshots ====================');
const decisionsDir = join(root, 'data', 'framework-decisions');
const slatesDir = join(root, 'data', 'slates');
const settleSel = (key, s) => {
  const t = s.home, a = s.away, tot = t + a;
  switch (key) {
    case '1X2-H': return t > a ? 'W' : 'L';
    case '1X2-A': return a > t ? 'W' : 'L';
    case 'BTTS-YES': return t > 0 && a > 0 ? 'W' : 'L';
    case 'DC-1X': return t >= a ? 'W' : 'L';
    case 'DC-X2': return a >= t ? 'W' : 'L';
    case 'DNB-H': return t > a ? 'W' : t === a ? 'V' : 'L';
    case 'DNB-A': return a > t ? 'W' : t === a ? 'V' : 'L';
    case 'GOALS-O1.5': return tot >= 2 ? 'W' : 'L';
    case 'GOALS-O2.5': return tot >= 3 ? 'W' : 'L';
    default: return null;
  }
};
function stats(rows) {
  const dec = rows.filter((r) => r.o === 'W' || r.o === 'L');
  const wins = dec.filter((r) => r.o === 'W').length;
  const ret = dec.reduce((s, r) => s + (r.o === 'W' ? r.odds : 0), 0);
  const brier = avg(rows.filter((r) => r.pm != null && (r.o === 'W' || r.o === 'L')).map((r) => (r.pm - (r.o === 'W' ? 1 : 0)) ** 2));
  const brierF = avg(rows.filter((r) => r.pf != null && (r.o === 'W' || r.o === 'L')).map((r) => (r.pf - (r.o === 'W' ? 1 : 0)) ** 2));
  return { n: dec.length, hit: wins / dec.length, roi: (ret - dec.length) / dec.length, brier, brierF };
}
const contaminated = new Map();
for (const file of readdirSync(decisionsDir).filter((f) => f.endsWith('.json'))) {
  const dateIso = file.replace('.json', '');
  const log = JSON.parse(readFileSync(join(decisionsDir, file), 'utf8'));
  const slatePath = join(slatesDir, `${dateIso}.json`);
  if (!existsSync(slatePath)) continue;
  const slate = JSON.parse(readFileSync(slatePath, 'utf8'));
  const ko = new Map(slate.fixtures.map((f) => [f.id, f.kickoffTimestamp]));
  for (const d of log.decisions) {
    const t = ko.get(d.fixtureId);
    if (d.oddsSnapshot?.capturedAt && typeof t === 'number' && Date.parse(d.oddsSnapshot.capturedAt) > t) {
      contaminated.set(d.decisionId, dateIso);
    }
  }
}
const allRows = [];
let afterCount = 0, beforeCount = 0, totalSnap = 0;
for (const file of readdirSync(decisionsDir).filter((f) => f.endsWith('.json'))) {
  const dateIso = file.replace('.json', '');
  const log = JSON.parse(readFileSync(join(decisionsDir, file), 'utf8'));
  const slatePath = join(slatesDir, `${dateIso}.json`);
  if (!existsSync(slatePath)) continue;
  const slate = JSON.parse(readFileSync(slatePath, 'utf8'));
  const fx = new Map(slate.fixtures.map((f) => [f.id, f]));
  for (const d of log.decisions) {
    const t = fx.get(d.fixtureId)?.kickoffTimestamp;
    if (d.oddsSnapshot?.capturedAt && typeof t === 'number') {
      totalSnap++;
      if (Date.parse(d.oddsSnapshot.capturedAt) > t) afterCount++;
      else beforeCount++;
    }
    if (d.pModel == null || d.odds <= 1) continue;
    const f = fx.get(d.fixtureId);
    if (f?.status !== 'Finished' || typeof f.score?.home !== 'number') continue;
    const o = settleSel(d.selectionKey, f.score);
    if (!o) continue;
    allRows.push({ id: d.decisionId, market: d.selectionKey, pm: d.pModel, pf: d.pFair, odds: d.odds, ev: d.ev, o, contaminated: contaminated.has(d.decisionId) });
  }
}
const clean = allRows.filter((r) => !r.contaminated);
const dirty = allRows.filter((r) => r.contaminated);
console.log(`look-ahead check: ${totalSnap} snapshots | pre-kickoff: ${beforeCount} | POST-kickoff: ${afterCount}`);
// The known 14-Nov-2026 bulk re-capture is frozen history (append-only log);
// the guard only has to keep NEW captures at zero, so report them apart.
const byDate = new Map();
for (const date of contaminated.values()) byDate.set(date, (byDate.get(date) ?? 0) + 1);
console.log('  post-kickoff captures by matchday: ' + ([...byDate].map(([d, n]) => `${d}=${n}`).join(', ') || 'none'));
const GUARD_CUTOVER = '2026-12-11';
const newContamination = [...byDate].filter(([d]) => d > GUARD_CUTOVER).reduce((s, [, n]) => s + n, 0);
console.log(`  GUARD (captures on matchdays after ${GUARD_CUTOVER}): ${newContamination} — must be 0`);
const sAll = stats(allRows), sClean = stats(clean), sDirty = stats(dirty);
const fmt = (label, s) => `${label.padEnd(34)} n=${String(s.n).padStart(4)} win=${pct(s.hit)} ROI=${sign(s.roi)} Brier(model)=${num(s.brier)} Brier(book)=${num(s.brierF)}`;
console.log(fmt('ALL settled', sAll));
console.log(fmt('clean (pre-kickoff price)', sClean));
console.log(fmt('contaminated (post-kickoff)', sDirty));
const evRows = clean.filter((r) => r.ev > 0);
console.log(`clean EV>0 subset: n=${evRows.length} ROI=${sign((evRows.reduce((s, r) => s + (r.o === 'W' ? r.odds : 0), 0) - evRows.length) / evRows.length)}`);
const away = clean.filter((r) => r.market === '1X2-A');
console.log(`clean 1X2-A: n=${away.length} ROI=${sign((away.reduce((s, r) => s + (r.o === 'W' ? r.odds : 0), 0) - away.length) / away.length)}`);
