/**
 * Targeted settlement audit: ledger tickets containing "Draw No Bet" legs.
 *
 * Context: until the feed fix landed (see src/utils/dnbPricing.ts, commit
 * 6c0d209), archived "Draw No Bet" prices were First Half Winner prices (feed
 * bet id 13). The ledger settles DNB legs against the full-time score
 * (draw -> Void), i.e. every recorded DNB ticket outcome assumes FT-DNB rules
 * at FH-winner prices.
 *
 * This audit re-settles each DNB ticket two ways and quantifies the gap:
 *   A "asRecorded": the ledger's own rules (FT-DNB settlement) — verifies the
 *     recorded status/settledReturn reproduces.
 *   B "faithful": DNB legs settled as what the prices actually were (First
 *     Half Winner: team leading at HT wins, HT draw loses, 3-way market).
 *     Non-DNB legs unchanged. Tickets dated from the feed fix onward keep
 *     FT-DNB rules.
 *
 * Read-only: writes nothing back to the ledger.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { dnbPriceKind } from '../src/utils/dnbPricing.ts';

const DATA_DIR = join(process.cwd(), 'data');
const SLATES_DIR = join(DATA_DIR, 'slates');

/* ---------- settlement rules (ported from src/utils/accaMath.ts) ---------- */

function settleLeg(fixture: any, leg: any, mode: string): string {
  if (fixture.status === 'Void') return 'Void';
  if (fixture.status === 'Scheduled' || fixture.status === 'Pending') return 'Pending';
  if (fixture.status === 'Live') return 'Live';

  const home = fixture.score?.home;
  const away = fixture.score?.away;
  if (typeof home !== 'number' || typeof away !== 'number') return 'Pending';

  const id = String(leg.marketId || '').toLowerCase();
  const label = String(leg.marketLabel || '').toLowerCase();
  const type = leg.marketType;
  const totalGoals = home + away;

  if (type === '1X2') {
    if (id.endsWith('1x2-h')) return home > away ? 'Win' : 'Lost';
    if (id.endsWith('1x2-d') || label === 'draw') return home === away ? 'Win' : 'Lost';
    if (id.endsWith('1x2-a')) return away > home ? 'Win' : 'Lost';
    if (label.includes(String(fixture.homeTeam || '').toLowerCase())) return home > away ? 'Win' : 'Lost';
    if (label.includes(String(fixture.awayTeam || '').toLowerCase())) return away > home ? 'Win' : 'Lost';
  }

  if (type === 'Double Chance') {
    if (id.endsWith('dc-1x') || label.startsWith('1x')) return home >= away ? 'Win' : 'Lost';
    if (id.endsWith('dc-x2') || label.startsWith('x2')) return away >= home ? 'Win' : 'Lost';
    if (id.endsWith('dc-12') || label.startsWith('12')) return home !== away ? 'Win' : 'Lost';
  }

  if (type === 'Goals') {
    const over = label.match(/over\s+(\d+(?:\.\d+)?)/i);
    if (over) return totalGoals > Number(over[1]) ? 'Win' : 'Lost';
    const under = label.match(/under\s+(\d+(?:\.\d+)?)/i);
    if (under) return totalGoals < Number(under[1]) ? 'Win' : 'Lost';
  }

  if (type === 'BTTS') {
    if (label.includes('no')) return home === 0 || away === 0 ? 'Win' : 'Lost';
    return home >= 1 && away >= 1 ? 'Win' : 'Lost';
  }

  if (type === 'Draw No Bet') {
    // Faithful mode: pre-fix tickets priced as First Half Winner -> settle on HT score.
    if (
      mode === 'faithful' &&
      dnbPriceKind(String(fixture.matchDateIso || '')) === 'fh-winner'
    ) {
      const htHome = fixture.score?.halftimeHome;
      const htAway = fixture.score?.halftimeAway;
      if (typeof htHome === 'number' && typeof htAway === 'number') {
        const homeLeg =
          id.endsWith('dnb-h') || label.includes(String(fixture.homeTeam || '').toLowerCase());
        if (homeLeg) return htHome > htAway ? 'Win' : 'Lost';
        if (id.endsWith('dnb-a') || label.includes(String(fixture.awayTeam || '').toLowerCase())) {
          return htAway > htHome ? 'Win' : 'Lost';
        }
      }
    }
    if (home === away) return 'Void';
    if (id.endsWith('dnb-h') || label.includes(String(fixture.homeTeam || '').toLowerCase())) {
      return home > away ? 'Win' : 'Lost';
    }
    if (id.endsWith('dnb-a') || label.includes(String(fixture.awayTeam || '').toLowerCase())) {
      return away > home ? 'Win' : 'Lost';
    }
  }

  return 'Pending';
}

/** Mirrors evaluateTicketSettlement: void leg = odds 1.00, any Lost kills ticket. */
function settleTicket(ticket: any, mode: string) {
  let winCount = 0, lostCount = 0, voidCount = 0, pendingCount = 0, liveCount = 0;
  let effectiveOdds = 1;
  const legStatuses: string[] = [];
  let unknownFixture = false;

  for (const leg of ticket.legs ?? []) {
    const fixture = fixtureFor(ticket, leg);
    if (!fixture) { unknownFixture = true; pendingCount++; effectiveOdds *= leg.odds; legStatuses.push('Unknown'); continue; }
    const status = settleLeg(fixture, leg, mode);
    legStatuses.push(status);
    if (status === 'Win') { winCount++; effectiveOdds *= leg.odds; }
    else if (status === 'Lost') { lostCount++; effectiveOdds *= leg.odds; }
    else if (status === 'Void') { voidCount++; }
    else if (status === 'Live') { liveCount++; effectiveOdds *= leg.odds; }
    else { pendingCount++; effectiveOdds *= leg.odds; }
  }

  const rounded = Math.round(effectiveOdds * 100) / 100;
  let status = 'Pending';
  let settledReturn = Math.round(ticket.stake * rounded * 100) / 100;
  if (lostCount > 0) { status = 'Lost'; settledReturn = 0; }
  else if (liveCount > 0) { status = 'Live'; }
  else if (pendingCount > 0) { status = 'Pending'; }
  else if (voidCount === (ticket.legs ?? []).length) { status = 'Void'; settledReturn = ticket.stake; }
  else if (winCount > 0) { status = 'Win'; }

  return { status, effectiveOdds: rounded, settledReturn, unknownFixture, legStatuses };
}

/* ------------------------------- load data -------------------------------- */

// Some fixtures appear in several slates (e.g. voided on the day, later
// re-reported finished after a reschedule — fixture 1647212). Settlement must
// use the day-of state, so keep every occurrence per fixture id.
const occurrencesById = new Map<string, Array<{ slateDate: string; fx: any }>>(); // id -> occurrences in archive order
const slateFiles = readdirSync(SLATES_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
for (const file of slateFiles) {
  const slateDate = file.replace('.json', '');
  const slate = JSON.parse(readFileSync(join(SLATES_DIR, file), 'utf8'));
  for (const fx of slate.fixtures ?? []) {
    const id = String(fx.id);
    if (!occurrencesById.has(id)) occurrencesById.set(id, []);
    occurrencesById.get(id)!.push({ slateDate, fx });
  }
}

/** Day-of fixture state: occurrence from the ticket's own slate, else earliest. */
function fixtureFor(ticket: any, leg: any) {
  const occurrences = occurrencesById.get(String(leg.fixtureId));
  if (!occurrences || occurrences.length === 0) return null;
  const sameDay = occurrences.find((o) => o.slateDate === ticket.dateIso);
  return (sameDay ?? occurrences[0]).fx;
}

const ledger = JSON.parse(readFileSync(join(DATA_DIR, 'ledger', 'tickets.json'), 'utf8'));
const dnbTickets = ledger.tickets.filter((t: any) =>
  (t.legs ?? []).some((x: any) => String(x.marketId || '').toLowerCase().includes('dnb') || x.marketType === 'Draw No Bet')
);

/* --------------------------------- audit ---------------------------------- */

let recordedReturn = 0, faithfulReturn = 0, recomputeReturn = 0;
let mismatchesRecorded = 0, flips = 0, unknownFixtures = 0;
const flipRows: any[] = [];
const strategyStats = new Map<string, { n: number; stake: number; recorded: number; faithful: number }>();

for (const t of dnbTickets) {
  const rec = settleTicket(t, 'asRecorded');
  const fai = settleTicket(t, 'faithful');

  if (rec.status !== t.status || Math.abs(rec.settledReturn - (t.settledReturn ?? 0)) > 0.01) {
    mismatchesRecorded++;
    console.log(`RECORDED-MISMATCH ${t.id} recorded=${t.status}/${t.settledReturn} recomputed=${rec.status}/${rec.settledReturn}`);
  }
  if (rec.unknownFixture || fai.unknownFixture) unknownFixtures++;

  const settled = ['Win', 'Lost', 'Void'].includes(t.status);
  if (settled) {
    const stake = t.stake ?? 1;
    recordedReturn += t.settledReturn ?? 0;
    recomputeReturn += rec.settledReturn;
    faithfulReturn += fai.settledReturn;

    const key = t.strategy ?? t.kind;
    if (!strategyStats.has(key)) strategyStats.set(key, { n: 0, stake: 0, recorded: 0, faithful: 0 });
    const s = strategyStats.get(key)!;
    s.n++; s.stake += stake; s.recorded += t.settledReturn ?? 0; s.faithful += fai.settledReturn;

    if (fai.status !== t.status) {
      flips++;
      const dnbLegs = (t.legs ?? []).filter((x: any) => String(x.marketId || '').toLowerCase().includes('dnb') || x.marketType === 'Draw No Bet');
      const details = dnbLegs.map((leg: any) => {
        const fx = fixtureFor(t, leg);
        const score = fx?.score ? `${fx.score.home}-${fx.score.away} (HT ${fx.score.halftimeHome ?? '?'}-${fx.score.halftimeAway ?? '?'})` : 'no score';
        return `${leg.homeTeam} v ${leg.awayTeam} @${leg.odds} ${score}`;
      });
      flipRows.push({
        id: t.id, date: t.dateIso, strategy: t.strategy, label: t.label,
        totalOdds: t.totalOdds, recorded: `${t.status} (${t.settledReturn?.toFixed(2) ?? 0})`,
        faithful: `${fai.status} (${fai.settledReturn.toFixed(2)})`,
        legs: details,
      });
    }
  }
}

const settledTickets = dnbTickets.filter((t: any) => ['Win', 'Lost', 'Void'].includes(t.status));

console.log(`\nDNB tickets: ${dnbTickets.length} (settled: Win/Lost/Void audited; unknown fixtures: ${unknownFixtures})`);
console.log(`Recorded-ledger recheck: ${mismatchesRecorded === 0 ? 'PASS — all recorded statuses/returns reproduce exactly' : mismatchesRecorded + ' mismatches (see above)'}`);
console.log(`\nFlat 1u-per-ticket economics over settled DNB tickets:`);
console.log(`  Stake (recorded):       ${settledTickets.length} tickets`);
console.log(`  Returns as recorded:    ${recordedReturn.toFixed(2)}u  ->  P&L ${(recordedReturn - settledTickets.length).toFixed(2)}u`);
console.log(`  Returns faithful (B):   ${faithfulReturn.toFixed(2)}u  ->  P&L ${(faithfulReturn - settledTickets.length).toFixed(2)}u`);
console.log(`  Unit swing:             ${(faithfulReturn - recordedReturn).toFixed(2)}u`);

console.log(`\nBy strategy (stake = 1u per ticket):`);
for (const [key, s] of [...strategyStats.entries()].sort()) {
  console.log(`  ${key.padEnd(12)} n=${String(s.n).padStart(3)}  recorded P&L ${(s.recorded - s.stake).toFixed(2)}u  faithful P&L ${(s.faithful - s.stake).toFixed(2)}u  swing ${(s.faithful - s.recorded).toFixed(2)}u`);
}

console.log(`\nStatus flips (recorded -> faithful): ${flips}`);
for (const row of flipRows) {
  console.log(`\n  ${row.id} ${row.date} ${row.label} odds=${row.totalOdds}  ${row.recorded} -> ${row.faithful}`);
  for (const d of row.legs) console.log(`     DNB leg: ${d}`);
}
if (flipRows.length === 0) console.log('  (none)');
