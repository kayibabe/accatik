/**
 * Ad-hoc analysis: performance of filter selections "1 (DNB)" and "2 (DNB)"
 * bucketed by market win probability floors (Any, >=30%, ... >=90%),
 * inception to date. Mirrors server/lib/slateFilterPerformance.ts conventions:
 * flat 1u stake, Win/Lost settled (Void excluded from stake), P&L = returns - stake,
 * ROI = P&L / stake, hitRate = wins / (wins + losses).
 *
 * Two settlement views, because the archive mislabeled First Half Winner prices
 * (feed bet id 13) as "Draw No Bet" until the feed fix landed on 2026-12-12
 * (commit 6c0d209 switched sourcing to bet id 2, true full-match DNB):
 *   A "asDNB": every archived DNB row settled against the full-time score
 *     (draw -> Void), i.e. how the filter chip / evaluateMarketSettlement reads it.
 *   B "faithful": rows archived before 2026-12-12 settled as what the prices
 *     actually were (First Half Winner: team leading at HT wins, HT draw loses,
 *     3-way market); rows from 2026-12-12 onward settle as true full-match DNB.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const SLATES_DIR = join(process.cwd(), 'data', 'slates');
const FEED_FIX_DATE = '2026-12-12'; // findBet(2,'home/away') landed here

const THRESHOLDS = [0, 30, 40, 50, 60, 70, 80, 90];
const SELECTIONS = [
  { key: 'DNB-1', label: '1 (DNB)' },
  { key: 'DNB-2', label: '2 (DNB)' },
];
const VIEWS = ['asDNB', 'faithful'];

function isPriced(market) {
  return typeof market?.odds === 'number' && market.odds > 1;
}

function marketProbability(market) {
  const fp = market.fairProbability;
  if (typeof fp === 'number' && Number.isFinite(fp) && fp > 0) return fp;
  return market.impliedProbability;
}

function resolveSelection(market, fixture) {
  const id = String(market.id || '').toLowerCase();
  const label = String(market.label || '').toLowerCase();
  const home = String(fixture.homeTeam || '').toLowerCase();
  const away = String(fixture.awayTeam || '').toLowerCase();
  if (id.endsWith('dnb-h') || (label && home && label.includes(home))) return 'DNB-1';
  if (id.endsWith('dnb-a') || (label && away && label.includes(away))) return 'DNB-2';
  return null;
}

function settle(fixture, market, view, priceKind) {
  if (fixture.status === 'Void') return 'Void';
  const home = fixture.score?.home;
  const away = fixture.score?.away;
  const htHome = fixture.score?.halftimeHome;
  const htAway = fixture.score?.halftimeAway;
  if (typeof home !== 'number' || typeof away !== 'number') return 'Pending';

  const sel = resolveSelection(market, fixture);
  if (sel === null) return 'Pending';

  if (view === 'faithful' && priceKind === 'fh-winner') {
    if (typeof htHome !== 'number' || typeof htAway !== 'number') return 'Pending';
    if (sel === 'DNB-1') return htHome > htAway ? 'Win' : 'Lost';
    return htAway > htHome ? 'Win' : 'Lost';
  }

  // Full-time draw-no-bet settlement
  if (home === away) return 'Void';
  if (sel === 'DNB-1') return home > away ? 'Win' : 'Lost';
  return away > home ? 'Win' : 'Lost';
}

const newTally = () => ({
  settled: 0, wins: 0, losses: 0, voids: 0, pending: 0,
  returns: 0, oddsSum: 0, probabilitySum: 0, probabilityCount: 0,
});

const dates = readdirSync(SLATES_DIR)
  .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
  .sort();

const tallies = new Map(); // `${view}:${threshold}:${selKey}` -> tally
for (const v of VIEWS)
  for (const t of THRESHOLDS)
    for (const s of SELECTIONS)
      tallies.set(`${v}:${t}:${s.key}`, newTally());

let fixturesScanned = 0;
let fixturesUsed = 0;
let dnbRowsSeen = 0;
let fhRows = 0;
let trueDnbRows = 0;
let firstDate = null;
let lastDate = null;

for (const file of dates) {
  const dateIso = file.replace('.json', '');
  const slate = JSON.parse(readFileSync(join(SLATES_DIR, file), 'utf8'));
  for (const raw of slate.fixtures ?? []) {
    fixturesScanned += 1;
    if (
      raw.status !== 'Finished' ||
      typeof raw.score?.home !== 'number' ||
      typeof raw.score?.away !== 'number' ||
      raw.priceQuality !== 'prematch'
    ) continue;

    const seen = new Set();
    const dnbMarkets = [];
    for (const pool of [raw.markets ?? [], raw.allMarkets ?? []]) {
      for (const market of pool) {
        if (market.marketType !== 'Draw No Bet') continue;
        if (!isPriced(market) || seen.has(market.id)) continue;
        const sel = resolveSelection(market, raw);
        if (!sel) continue;
        seen.add(market.id);
        dnbMarkets.push({ market, sel });
      }
    }
    if (dnbMarkets.length === 0) continue;

    fixturesUsed += 1;
    if (!firstDate) firstDate = dateIso;
    lastDate = dateIso;
    const priceKind = dateIso < FEED_FIX_DATE ? 'fh-winner' : 'ft-dnb';

    for (const { market, sel } of dnbMarkets) {
      dnbRowsSeen += 1;
      if (priceKind === 'fh-winner') fhRows += 1; else trueDnbRows += 1;
      const prob = marketProbability(market);
      for (const view of VIEWS) {
        const status = settle(raw, market, view, priceKind);
        for (const t of THRESHOLDS) {
          if (prob < t) continue;
          const tally = tallies.get(`${view}:${t}:${sel}`);
          if (status === 'Win') {
            tally.settled += 1; tally.wins += 1; tally.returns += market.odds;
            tally.oddsSum += market.odds;
          } else if (status === 'Lost') {
            tally.settled += 1; tally.losses += 1;
            tally.oddsSum += market.odds;
          } else if (status === 'Void') {
            tally.voids += 1;
          } else {
            tally.pending += 1;
          }
          if (status === 'Win' || status === 'Lost') {
            if (Number.isFinite(prob)) { tally.probabilitySum += prob; tally.probabilityCount += 1; }
          }
        }
      }
    }
  }
}

const round = (x, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

function printTable(view) {
  console.log(`\n================ View: ${view === 'asDNB'
    ? 'A — settle every archived DNB row as full-match DNB (chip convention)'
    : 'B — settle prices faithfully (pre-2026-12-12 = First Half Winner; 2026-12-12+ = true DNB)'} ================`);
  for (const sel of SELECTIONS) {
    console.log(`\n--- ${sel.label} ---`);
    console.log(
      'Floor | Settled | W-L-V | HitRate | AvgOdds | BrkEven% | P&L(u) | ROI%  | AvgProb%'
    );
    console.log('-'.repeat(92));
    for (const t of THRESHOLDS) {
      const tally = tallies.get(`${view}:${t}:${sel.key}`);
      const stake = tally.wins + tally.losses;
      const hitRate = stake > 0 ? round((tally.wins / stake) * 100) : null;
      const avgOdds = stake > 0 ? round(tally.oddsSum / stake, 2) : null;
      const breakeven = avgOdds ? round((1 / avgOdds) * 100) : null;
      const netPnl = round(tally.returns - stake, 2);
      const roi = stake > 0 ? round(((tally.returns - stake) / stake) * 100) : null;
      const avgProb = tally.probabilityCount > 0 ? round(tally.probabilitySum / tally.probabilityCount) : null;
      const floorLabel = t === 0 ? 'Any' : `>=${t}%`;
      console.log(
        `${floorLabel.padEnd(6)}| ${String(stake).padStart(7)} | ${tally.wins}-${tally.losses}-${tally.voids}` +
        ` | ${hitRate === null ? '  -  ' : String(hitRate).padStart(6) + '%'}` +
        ` | ${avgOdds === null ? '  -  ' : String(avgOdds).padStart(6)}` +
        ` | ${breakeven === null ? '  -  ' : String(breakeven).padStart(6)}` +
        ` | ${String(netPnl).padStart(6)} | ${roi === null ? '  -  ' : String(roi).padStart(5)}` +
        ` | ${avgProb === null ? '  -  ' : String(avgProb).padStart(6)}`
      );
    }
  }
}

printTable('asDNB');
printTable('faithful');

console.log(`\nSlates scanned: ${dates.length} (finished+prematch DNB coverage: ${firstDate} -> ${lastDate})`);
console.log(`Fixtures scanned: ${fixturesScanned}, finished+prematch with DNB rows: ${fixturesUsed}`);
console.log(`DNB price rows used: ${dnbRowsSeen} (First-Half-Winner-priced: ${fhRows}, true-DNB-priced: ${trueDnbRows})`);
console.log('Convention: flat 1u stake, Void excluded from stake/ROI (stake returned), per slateFilterPerformance.ts');
console.log('Coverage note: slates 2026-12-01..2026-12-08 were captured live/unknown quality, so the prematch rule drops them (same as the system analytics).');
