/**
 * Market-priced accumulator backtest.
 *
 * Replays the QwantEj-style "honest likely winners" builder
 * (`src/utils/marketAcca.ts`) over archived matchdays:
 *
 *   - only fixtures whose price block was captured strictly before kickoff
 *     are used (same gate as `scripts/acca-backtest.ts`);
 *   - legs are priced at the archived de-vigged fair probability, so the
 *     result measures the product rule (most likely ticket in a tier's odds
 *     band, tight leg budget, margin cap), not a model edge;
 *   - each matchday builds the Conservative and Balanced tiers under the
 *     portfolio exposure rules, settles every leg from the final score, and
 *     also reports the Conservative-first daily merge (QwantEj's daily
 *     accumulator).
 *
 * Usage:
 *   npx tsx scripts/market-acca-backtest.ts
 *   npx tsx scripts/market-acca-backtest.ts --margins=0.06,0.07,0.08,0.09,0.10
 *   npx tsx scripts/market-acca-backtest.ts --detail
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AccaLeg, Fixture } from '../src/types/fixtures.ts';
import {
  buildMarketTicketPortfolio,
  type MarketAccaOptions,
  type MarketTicket,
} from '../src/utils/marketAcca.ts';
import { evaluateTicketSettlement } from '../src/utils/accaMath.ts';
import { DNB_FEED_FIX_DATE } from '../src/utils/dnbPricing.ts';
import { isStrictPrematchPrice } from '../src/utils/priceQuality.ts';
import { listArchivedSlateDates, readArchivedSlate } from '../server/lib/slateArchive.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
void ROOT;

const detail = process.argv.includes('--detail');
const marginArg = process.argv.find((arg) => arg.startsWith('--margins='));
const margins = marginArg
  ? marginArg
      .slice('--margins='.length)
      .split(',')
      .map(Number)
      .filter((value) => Number.isFinite(value) && value > 0)
  : [0.07, 0.09, 0.1, 0.12];

interface Outcome {
  status: string;
  odds: number;
  fairChance: number;
  expectedRoi: number;
  returnValue: number;
  legs: number;
  margin: number;
}

interface Summary {
  tickets: number;
  wins: number;
  losses: number;
  voids: number;
  pending: number;
  stake: number;
  returns: number;
  oddsSum: number;
  fairSum: number;
  evSum: number;
  marginSum: number;
  legSum: number;
  roi: number | null;
  hitRate: number | null;
  avgOdds: number | null;
  avgFairChance: number | null;
  avgExpectedRoi: number | null;
  avgMargin: number | null;
}

function emptySummary(): Summary {
  return {
    tickets: 0,
    wins: 0,
    losses: 0,
    voids: 0,
    pending: 0,
    stake: 0,
    returns: 0,
    oddsSum: 0,
    fairSum: 0,
    evSum: 0,
    marginSum: 0,
    legSum: 0,
    roi: null,
    hitRate: null,
    avgOdds: null,
    avgFairChance: null,
    avgExpectedRoi: null,
    avgMargin: null,
  };
}

function addOutcome(summary: Summary, outcome: Outcome): void {
  if (outcome.status === 'Pending' || outcome.status === 'Live') {
    summary.pending += 1;
    return;
  }
  summary.tickets += 1;
  summary.stake += 1;
  summary.returns += outcome.returnValue;
  summary.oddsSum += outcome.odds;
  summary.fairSum += outcome.fairChance;
  summary.evSum += outcome.expectedRoi;
  summary.marginSum += outcome.margin;
  summary.legSum += outcome.legs;
  if (outcome.status === 'Win') summary.wins += 1;
  else if (outcome.status === 'Lost') summary.losses += 1;
  else summary.voids += 1;
}

function finishSummary(summary: Summary): Summary {
  const decided = summary.wins + summary.losses;
  summary.roi =
    summary.stake > 0 ? ((summary.returns - summary.stake) / summary.stake) * 100 : null;
  summary.hitRate = decided > 0 ? (summary.wins / decided) * 100 : null;
  summary.avgOdds = summary.tickets > 0 ? summary.oddsSum / summary.tickets : null;
  summary.avgFairChance =
    summary.tickets > 0 ? summary.fairSum / summary.tickets : null;
  summary.avgExpectedRoi =
    summary.tickets > 0 ? summary.evSum / summary.tickets : null;
  summary.avgMargin = summary.tickets > 0 ? summary.marginSum / summary.tickets : null;
  return summary;
}

function pct(value: number | null): string {
  return value === null ? '   -' : `${value.toFixed(1)}%`;
}

function settleTicket(
  ticket: MarketTicket,
  fixturesById: Map<string, Fixture>
): Outcome {
  const summary = evaluateTicketSettlement(ticket.legs, [...fixturesById.values()], 1);
  return {
    status: summary.status,
    odds: ticket.combinedOdds,
    fairChance: ticket.fairChance,
    expectedRoi: ticket.expectedRoi,
    returnValue: summary.settledReturn,
    legs: ticket.legs.length,
    margin: ticket.averageMargin,
  };
}

interface DayFixtures {
  dateIso: string;
  fixtures: Fixture[];
  fixturesById: Map<string, Fixture>;
}

function stripPreFixDnb(fixture: Fixture, dateIso: string): Fixture {
  if (dateIso >= DNB_FEED_FIX_DATE) return fixture;
  const withoutDnb = <T extends { marketType: string }>(markets: T[]): T[] =>
    markets.filter((market) => market.marketType !== 'Draw No Bet');
  return {
    ...fixture,
    markets: withoutDnb(fixture.markets),
    allMarkets: fixture.allMarkets ? withoutDnb(fixture.allMarkets) : undefined,
  };
}

function dailyMerge(conservative: MarketTicket | null, balanced: MarketTicket | null): AccaLeg[] {
  const merged: AccaLeg[] = [];
  const seen = new Set<string>();
  for (const ticket of [conservative, balanced]) {
    if (!ticket) continue;
    for (const leg of ticket.legs) {
      if (seen.has(leg.fixtureId)) continue;
      seen.add(leg.fixtureId);
      merged.push(leg);
    }
  }
  return merged;
}

async function main(): Promise<void> {
  const dates = (await listArchivedSlateDates()).slice().sort();
  const seenFixtureIds = new Set<string>();
  const days: DayFixtures[] = [];

  for (const dateIso of dates) {
    const slate = await readArchivedSlate(dateIso);
    if (!slate) continue;
    const fixtures: Fixture[] = [];
    for (const fixture of slate.fixtures) {
      if (seenFixtureIds.has(fixture.id)) continue;
      if (!isStrictPrematchPrice(fixture)) continue;
      if (fixture.status !== 'Finished') continue;
      if (
        fixture.score?.home === null ||
        fixture.score?.home === undefined ||
        fixture.score?.away === null ||
        fixture.score?.away === undefined
      ) {
        continue;
      }
      seenFixtureIds.add(fixture.id);
      fixtures.push(stripPreFixDnb(fixture, dateIso));
    }
    if (fixtures.length > 0) {
      days.push({
        dateIso,
        fixtures,
        fixturesById: new Map(fixtures.map((fixture) => [fixture.id, fixture])),
      });
    }
  }

  const totalFixtures = days.reduce((sum, day) => sum + day.fixtures.length, 0);
  console.log(
    `Market-priced accumulator backtest · ${days.length} matchdays · ${totalFixtures} strictly pre-match finished fixtures`
  );
  console.log(`Leg-margin caps tested: ${margins.join(', ')}`);

  for (const maxLegMargin of margins) {
    const options: MarketAccaOptions = { mode: 'replay', maxLegMargin };
    const conservative = emptySummary();
    const balanced = emptySummary();
    const merged = emptySummary();
    let conservativeDays = 0;
    let balancedDays = 0;
    let bothDays = 0;
    let anyDays = 0;
    let conservativeLegs = 0;
    let balancedLegs = 0;

    for (const day of days) {
      const portfolio = buildMarketTicketPortfolio(day.fixtures, options);
      const hasConservative = portfolio.conservative !== null;
      const hasBalanced = portfolio.balanced !== null;
      if (hasConservative) conservativeDays += 1;
      if (hasBalanced) balancedDays += 1;
      if (hasConservative && hasBalanced) bothDays += 1;
      if (hasConservative || hasBalanced) anyDays += 1;

      if (portfolio.conservative) {
        conservativeLegs += portfolio.conservative.legs.length;
        addOutcome(conservative, settleTicket(portfolio.conservative, day.fixturesById));
        if (detail) {
          const legs = portfolio.conservative.legs
            .map((leg) => `${leg.homeTeam}-${leg.awayTeam} ${leg.marketLabel}@${leg.odds}`)
            .join(' | ');
          const settled = settleTicket(portfolio.conservative, day.fixturesById);
          console.log(
            `  ${day.dateIso} C ${settled.status} ${settled.odds.toFixed(2)} [${legs}]`
          );
        }
      }
      if (portfolio.balanced) {
        balancedLegs += portfolio.balanced.legs.length;
        addOutcome(balanced, settleTicket(portfolio.balanced, day.fixturesById));
        if (detail) {
          const legs = portfolio.balanced.legs
            .map((leg) => `${leg.homeTeam}-${leg.awayTeam} ${leg.marketLabel}@${leg.odds}`)
            .join(' | ');
          const settled = settleTicket(portfolio.balanced, day.fixturesById);
          console.log(
            `  ${day.dateIso} B ${settled.status} ${settled.odds.toFixed(2)} [${legs}]`
          );
        }
      }

      const mergedLegs = dailyMerge(portfolio.conservative, portfolio.balanced);
      if (mergedLegs.length > 0) {
        const mergedFloats = mergedLegs.reduce((acc, leg) => {
          const fair = (leg.fairProbability ?? 0) / 100;
          return { odds: acc.odds * leg.odds, fair: acc.fair * fair };
        }, { odds: 1, fair: 1 });
        const ticket: MarketTicket = {
          tier: 'balanced',
          label: 'Daily merge',
          legs: mergedLegs,
          combinedOdds: mergedFloats.odds,
          probability: mergedFloats.fair,
          fairChance: mergedFloats.fair * 100,
          expectedValue: mergedFloats.fair * mergedFloats.odds - 1,
          expectedRoi: (mergedFloats.fair * mergedFloats.odds - 1) * 100,
          averageMargin:
            mergedLegs.reduce((sum, leg) => sum + (leg.fairProbability ? -(leg.fairProbability / 100 * leg.odds - 1) * 100 : 0), 0) /
            mergedLegs.length,
        };
        addOutcome(merged, settleTicket(ticket, day.fixturesById));
      }
    }

    const rows = [
      ['Conservative', finishSummary(conservative)],
      ['Balanced', finishSummary(balanced)],
      ['Daily merge', finishSummary(merged)],
    ] as const;
    console.log('');
    console.log(`maxLegMargin = ${(maxLegMargin * 100).toFixed(1)}%`);
    console.log(
      `days any=${anyDays} conservative=${conservativeDays} balanced=${balancedDays} both=${bothDays} · avg legs C=${(conservativeLegs / Math.max(1, conservativeDays)).toFixed(2)} B=${(balancedLegs / Math.max(1, balancedDays)).toFixed(2)}`
    );
    for (const [name, summary] of rows) {
      console.log(
        `  ${name.padEnd(13)} n=${String(summary.tickets).padStart(3)} W=${String(summary.wins).padStart(3)} L=${String(summary.losses).padStart(3)} V=${String(summary.voids).padStart(2)} P=${String(summary.pending).padStart(2)} hit=${pct(summary.hitRate).padStart(6)} avgOdds=${(summary.avgOdds ?? 0).toFixed(2).padStart(5)} fair=${pct(summary.avgFairChance).padStart(6)} expEV=${pct(summary.avgExpectedRoi).padStart(7)} margin=${(summary.avgMargin ?? 0).toFixed(1).padStart(5)}% ROI=${pct(summary.roi).padStart(7)}`
      );
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
