import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Fixture } from '../../src/types/fixtures.ts';
import type { LedgerFile, LedgerTicket } from '../../src/types/ledger.ts';
import type { MarketFrameworkAssessment } from '../../src/framework/assessment.ts';
import { makeFixture, makeLeg, makeMarket } from '../../src/utils/testFactories.ts';
import {
  backfillTicketGateVerdicts,
  closingQuotesBySelection,
  readLedger,
  recordClosingQuotes,
  recordRoiShadowTickets,
  recordShadowTickets,
  settleTicketsWithFixtures,
  summariseLedger,
  updateClosingPrices,
} from './ticketLedger.ts';

const ledgerDir = mkdtempSync(path.join(os.tmpdir(), 'matchslip-ledger-'));
process.env.MATCHSLIP_LEDGER_DIR = ledgerDir;

const NOW = Date.UTC(2026, 10, 19, 12, 0);

function qualifiedAssessment(marketId: string): MarketFrameworkAssessment {
  return {
    marketId,
    selectionKey: '1X2-H',
    status: 'QUALIFIED',
    reasonCodes: [],
    confidence: 'Low',
    confidenceDowngrades: [],
    flags: [],
    pModel: 0.75,
    pFair: 0.75,
    pUsed: 0.75,
    edge: 0,
    relativeEdge: 0,
    ev: 0.125,
    evStress: 0.125,
    pStress: 0.75,
    fairOdds: 1 / 0.75,
    oddsAgeSeconds: 60,
    marketComplete: true,
    benchmarkBook: 'Bet365',
    executionBook: 'Bet365',
    marketContext: null,
    value: {
      pModel: 0.75,
      pFair: 0.75,
      pUsed: 0.75,
      edge: 0,
      edgeUsed: 0,
      relativeEdge: 0,
      ev: 0.125,
      pStress: 0.75,
      evStress: 0.125,
      fairOdds: 1 / 0.75,
      hardFail: [],
      outlier: false,
    },
  };
}

after(() => {
  rmSync(ledgerDir, { recursive: true, force: true });
});

function pricedFixture(
  id: string,
  overrides: Partial<Fixture> = {}
): Fixture {
  return makeFixture({
    id,
    status: 'Scheduled',
    statusShort: 'NS',
    awaitingResult: false,
    score: { home: null, away: null },
    kickoffTimestamp: NOW + 60 * 60 * 1000,
    pricedAt: new Date(NOW - 60_000).toISOString(),
    priceQuality: 'prematch',
    markets: [
      {
        ...makeMarket(`${id}-1x2-h`, 1.5, '1X2', `${id} Win`),
        fairProbability: 75,
        framework: qualifiedAssessment(`${id}-1x2-h`),
      },
    ],
    recommendedPickId: `${id}-1x2-h`,
    ...overrides,
  });
}

const fixtures = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) =>
  pricedFixture(id)
);

test('records every engine variant once and rejects post-kickoff prices', async () => {
  const contaminated = pricedFixture('late', { priceQuality: 'live' });

  const first = await recordShadowTickets(
    '2026-11-19',
    [...fixtures, contaminated],
    NOW
  );
  assert.ok(first.added > 0, 'expected shadow tickets to be recorded');
  assert.equal(first.eligible, fixtures.length);

  const second = await recordShadowTickets(
    '2026-11-19',
    [...fixtures, contaminated],
    NOW
  );
  assert.equal(second.added, 0, 'recording must be idempotent');

  const ledger = await readLedger();
  assert.ok(ledger.tickets.length > 0);
  assert.ok(
    ledger.tickets.every((ticket) => ticket.priceQuality === 'prematch')
  );
  assert.ok(
    ledger.tickets.every((ticket) =>
      ticket.legs.every((leg) => leg.fixtureId !== 'late')
    )
  );
  // The gate is recorded alongside every budget so it can be graded later.
  assert.ok(
    ledger.tickets.every(
      (ticket) =>
        typeof ticket.guardRecommended === 'boolean' &&
        typeof ticket.guardEdgePts === 'number' &&
        typeof ticket.guardLegCap === 'number' &&
        (ticket.guardLegCap as number) <= ticket.legCount
    )
  );
  // Policy metadata is logged per ticket and per leg so calibration can be
  // reviewed by probability, market, league, odds band and ticket length.
  assert.ok(
    ledger.tickets.every(
      (ticket) =>
        typeof ticket.jointProbability === 'number' &&
        typeof ticket.fairOdds === 'number' &&
        typeof ticket.ticketEv === 'number' &&
        typeof ticket.legEvGatePassed === 'boolean' &&
        typeof ticket.exposureOk === 'boolean' &&
        typeof ticket.stakePct === 'number' &&
        (ticket.stakePct as number) >= 0 &&
        typeof ticket.kellyStakePct === 'number' &&
        typeof ticket.lottery === 'boolean'
    )
  );
  assert.ok(
    ledger.tickets.every((ticket) =>
      ticket.legs.every(
        (leg) =>
          typeof leg.modelProbability === 'number' &&
          typeof leg.noVigProbability === 'number' &&
          typeof leg.ev === 'number' &&
          typeof leg.marketFamily === 'string'
      )
    )
  );
  // Framework gate verdicts are stamped at write time for policy evaluation.
  assert.ok(
    ledger.tickets.every(
      (ticket) =>
        ticket.gates !== undefined &&
        typeof ticket.gates.assessed === 'boolean' &&
        typeof ticket.gates.qualified === 'boolean' &&
        typeof ticket.gates.fairProbability === 'boolean' &&
        typeof ticket.gates.legCap === 'boolean' &&
        typeof ticket.gates.value === 'boolean' &&
        typeof ticket.gates.stressEv === 'boolean' &&
        typeof ticket.gates.confidence === 'boolean' &&
        typeof ticket.gates.pass === 'boolean' &&
        ticket.gates.pass === (ticket.gates.assessed &&
          ticket.gates.qualified &&
          ticket.gates.fairProbability &&
          ticket.gates.legCap &&
          ticket.gates.value &&
          ticket.gates.stressEv &&
          ticket.gates.confidence)
    ),
    'every recorded ticket carries a consistent framework gate verdict'
  );
  // Default fixtures are assessed and qualified with fair probability 75%.
  assert.ok(
    ledger.tickets.every((ticket) => ticket.gates?.assessed === true),
    'new ticket legs carry their framework assessments'
  );
  assert.ok(
    ledger.tickets.every((ticket) => ticket.gates?.fairProbability === true),
    'new ticket legs clear the fair-probability floor'
  );
  assert.ok(
    ledger.tickets.every((ticket) =>
      ticket.legs.every((leg) => leg.placedPricedAt === fixtures[0].pricedAt)
    ),
    'new legs keep the exact placed-price capture timestamp'
  );
});

test('tracks closing-line value and settles every shadow ticket', async () => {
  const repriced = fixtures.map((fixture) => ({
    ...fixture,
    pricedAt: new Date(NOW + 60_000).toISOString(),
    markets: fixture.markets.map((market) => ({ ...market, odds: 1.4 })),
  }));
  await updateClosingPrices(repriced, NOW + 60_000);

  const finished = fixtures.map((fixture) => ({
    ...fixture,
    status: 'Finished' as const,
    statusShort: 'FT',
    score: { home: 2, away: 0 },
  }));
  await settleTicketsWithFixtures(finished);

  const summary = summariseLedger(await readLedger());

  assert.ok(summary.tickets > 0);
  assert.ok(
    (await readLedger()).tickets
      .filter((ticket) => ticket.dateIso === '2026-11-19')
      .every((ticket) =>
        ticket.legs.every((leg) => leg.result === 'Win')
      ),
    'settlement records every leg result on the ticket'
  );
  assert.equal(summary.won, summary.tickets);
  assert.equal(summary.lost, 0);
  assert.equal(summary.hitRate, 100);
  assert.ok((summary.roi ?? 0) > 0, 'all-winning short slips should profit');
  assert.ok((summary.avgClv ?? 0) > 0, 'shortening prices are positive CLV');
  assert.equal(summary.byPriceQuality[0].label, 'Pre-match prices');

  // The slate joins these quotes onto its markets by fixture and selection.
  const quotes = await closingQuotesBySelection();
  assert.ok(quotes.size > 0, 'expected closing quotes for the repriced legs');
  assert.equal(quotes.get('a:a-1x2-h')?.closingOdds, 1.4);
});

test('closing capture finds selections that exist only in the full ladder', async () => {
  const fixturesFull = ['full-a', 'full-b'].map((id) => {
    const fixture = pricedFixture(id);
    const extended = {
      ...makeMarket(`${id}-ou-25`, 2, 'Goals', 'Over 2.5 Goals'),
      fairProbability: 75,
      framework: qualifiedAssessment(`${id}-ou-25`),
    };
    return { ...fixture, allMarkets: [...fixture.markets, extended] };
  });
  const legs = fixturesFull.map((fixture) =>
    makeLeg(fixture.id, `${fixture.id}-ou-25`, 2, {
      marketLabel: 'Over 2.5 Goals',
      marketType: 'Goals',
      fairProbability: 75,
      framework: qualifiedAssessment(`${fixture.id}-ou-25`),
    })
  );
  await recordRoiShadowTickets(
    '2026-11-23',
    fixturesFull,
    [
      {
        strategy: 'goals',
        label: 'Full ladder test',
        targetOdds: 4,
        maxLegs: 2,
        legs,
      },
    ],
    NOW
  );

  const repriced = fixturesFull.map((fixture) => ({
    ...fixture,
    pricedAt: new Date(NOW + 60_000).toISOString(),
    allMarkets: fixture.allMarkets?.map((market) =>
      market.id.endsWith('ou-25') ? { ...market, odds: 1.8 } : market
    ),
  }));
  await updateClosingPrices(repriced, NOW + 60_000);

  const ticket = (await readLedger()).tickets.find(
    (candidate) => candidate.dateIso === '2026-11-23' && candidate.kind === 'roi'
  );
  assert.ok(ticket);
  for (const leg of ticket.legs) {
    assert.equal(leg.closingOdds, 1.8);
    assert.equal(leg.closingPricedAt, new Date(NOW + 60_000).toISOString());
    assert.equal(leg.placedPricedAt, fixturesFull[0].pricedAt);
  }
});

test('leaves CLV unknown when no later pre-match quote was observed', async () => {
  const unobserved = ['i', 'j', 'k'].map((id) => pricedFixture(id));
  await recordShadowTickets('2026-11-20', unobserved, NOW);

  const finished = unobserved.map((fixture) => ({
    ...fixture,
    status: 'Finished' as const,
    statusShort: 'FT',
    score: { home: 2, away: 0 },
  }));
  await settleTicketsWithFixtures(finished);

  const settled = (await readLedger()).tickets.filter(
    (ticket) => ticket.dateIso === '2026-11-20'
  );
  assert.ok(settled.length > 0, 'expected tickets for the unobserved date');
  assert.ok(
    settled.every(
      (ticket) =>
        ticket.clvPct === undefined && ticket.closingTotalOdds === undefined
    ),
    'settlement must not invent a closing price from the placed odds'
  );
  assert.ok(settled.every((ticket) => ticket.status === 'Win'));
});

test('ignores quotes captured after kickoff when closing the line', async () => {
  const closingWindow = ['l', 'm', 'n'].map((id) => pricedFixture(id));
  await recordShadowTickets('2026-11-21', closingWindow, NOW);

  const repriced = closingWindow.map((fixture) => ({
    ...fixture,
    markets: fixture.markets.map((market) => ({ ...market, odds: 1.2 })),
  }));
  const afterKickoff = NOW + 90 * 60 * 1000;
  await updateClosingPrices(repriced, afterKickoff);

  const open = (await readLedger()).tickets.filter(
    (ticket) => ticket.dateIso === '2026-11-21'
  );
  assert.ok(open.length > 0, 'expected tickets for the closing-window date');
  assert.ok(
    open.every((ticket) =>
      ticket.legs.every((leg) => leg.closingOdds === undefined)
    ),
    'a stale Scheduled fixture must not contribute an in-play closing quote'
  );
});

test('an observed closing quote is written directly, newest wins', async () => {
  const observed = [pricedFixture('o')];
  await recordShadowTickets('2026-11-22', observed, NOW);

  const later = new Date(NOW + 10 * 60_000).toISOString();
  const earlier = new Date(NOW + 5 * 60_000).toISOString();
  const beforePlaced = new Date(NOW - 90_000).toISOString();

  const tooEarly = await recordClosingQuotes([
    { fixtureId: 'o', marketId: 'o-1x2-h', closingOdds: 1.2, closingPricedAt: beforePlaced },
  ]);
  assert.equal(tooEarly, 0, 'a quote before the placed capture is ignored');

  const first = await recordClosingQuotes([
    { fixtureId: 'o', marketId: 'o-1x2-h', closingOdds: 1.4, closingPricedAt: later },
  ]);
  assert.ok(first > 0, 'expected ledger tickets to gain a closing quote');

  const second = await recordClosingQuotes([
    { fixtureId: 'o', marketId: 'o-1x2-h', closingOdds: 1.1, closingPricedAt: earlier },
  ]);
  assert.equal(second, 0, 'an older observation never overwrites a newer one');

  const tickets = (await readLedger()).tickets.filter(
    (ticket) => ticket.dateIso === '2026-11-22'
  );
  const oLeg = tickets.flatMap((ticket) => ticket.legs).find(
    (leg) => leg.marketId === 'o-1x2-h'
  );
  assert.equal(oLeg?.closingOdds, 1.4);
  assert.equal(oLeg?.closingPricedAt, later);
  assert.ok(tickets.every((ticket) => typeof ticket.clvPct === 'number'));
});

test('shadow recording rejects tickets when the framework qualifies nothing', async () => {
  // The λ=0 world: every selection fails the value gates, so neither the
  // product nor the measurement ledger may record a ticket built from them.
  const rejected = (marketId: string): MarketFrameworkAssessment => ({
    marketId,
    selectionKey: '1X2-H',
    status: 'REJECTED',
    reasonCodes: ['NON_POSITIVE_EV'],
    confidence: 'Low',
    confidenceDowngrades: [],
    flags: [],
    pModel: 0.4,
    pFair: 0.5,
    pUsed: 0.5,
    edge: -0.1,
    relativeEdge: -0.2,
    ev: -0.43,
    evStress: -0.5,
    pStress: 0.38,
    fairOdds: 2.5,
    oddsAgeSeconds: 60,
    marketComplete: true,
    benchmarkBook: 'Bet365',
    executionBook: 'Bet365',
    marketContext: null,
    value: {
      pModel: 0.4,
      pFair: 0.5,
      pUsed: 0.5,
      edge: -0.1,
      edgeUsed: 0,
      relativeEdge: -0.2,
      ev: -0.43,
      pStress: 0.38,
      evStress: -0.5,
      fairOdds: 2.5,
      hardFail: ['NON_POSITIVE_EV'],
      outlier: false,
    },
  });

  const assessed = ['r1', 'r2'].map((id) => {
    const fixture = pricedFixture(id);
    return {
      ...fixture,
      markets: fixture.markets.map((market) => ({
        ...market,
        framework: rejected(market.id),
      })),
    };
  });

  const result = await recordShadowTickets('2026-11-25', assessed, NOW);
  assert.equal(result.added, 0, 'unqualified legs must not enter new tickets');

  const tickets = (await readLedger()).tickets.filter(
    (ticket) => ticket.dateIso === '2026-11-25'
  );
  assert.equal(tickets.length, 0);
});

function shadowTicket(id: string, status: LedgerTicket['status'] = 'Pending'): LedgerTicket {
  return {
    id,
    dateIso: '2026-11-22',
    createdAt: new Date(NOW).toISOString(),
    kind: 'strategy',
    strategy: 'balanced',
    label: 'Balanced',
    targetOdds: 2.8,
    maxLegs: 3,
    priceQuality: 'prematch',
    legCount: 1,
    totalOdds: 2.8,
    fairProbability: null,
    stake: 1,
    status,
    legs: [],
  };
}

test('legacy tickets receive gate verdicts exactly once', () => {
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: new Date(NOW).toISOString(),
    tickets: [shadowTicket('legacy-without-gates')],
  };

  assert.equal(backfillTicketGateVerdicts(ledger), 1);
  assert.equal(ledger.tickets[0].gates?.assessed, false);
  assert.equal(ledger.tickets[0].gates?.qualified, false);
  assert.equal(ledger.tickets[0].gates?.fairProbability, false);
  assert.equal(ledger.tickets[0].gates?.pass, false);
  assert.equal(backfillTicketGateVerdicts(ledger), 0);
});

test('a ledger summary can be scoped to one day without losing the day list', () => {
  const ledger: LedgerFile = {
    version: 1,
    updatedAt: new Date(NOW).toISOString(),
    tickets: [
      { ...shadowTicket('older', 'Win'), dateIso: '2026-11-19' },
      { ...shadowTicket('newer', 'Lost'), dateIso: '2026-11-20' },
    ],
  };

  const all = summariseLedger(ledger);
  assert.equal(all.dateIso, null);
  assert.deepEqual(all.availableDates, ['2026-11-20', '2026-11-19']);
  assert.equal(all.tickets, 2);

  const day = summariseLedger(ledger, '2026-11-20');
  assert.equal(day.dateIso, '2026-11-20');
  assert.equal(day.tickets, 1);
  assert.equal(day.won, 0);
  assert.equal(day.lost, 1);
  assert.deepEqual(day.recent.map((ticket) => ticket.id), ['newer']);
  assert.deepEqual(day.availableDates, all.availableDates);

  const empty = summariseLedger(ledger, '2026-11-18');
  assert.equal(empty.tickets, 0);
  assert.equal(empty.roi, null);
  assert.deepEqual(empty.byVariant, []);

  assert.equal(summariseLedger(ledger, 'not-a-date').tickets, 2);
});
