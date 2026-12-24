import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Fixture, MarketOption } from '../../src/types/fixtures.ts';
import type { MarketFrameworkAssessment } from '../../src/framework/assessment.ts';
import { makeFixture, makeMarket } from '../../src/utils/testFactories.ts';
import {
  buildAccaTicketDrafts,
  listAccaTicketArchiveDates,
  readAccaTicketArchive,
  recordAccaTickets,
  recordDailyAccaTickets,
} from './accaTicketArchive.ts';

const NOW = Date.UTC(2026, 11, 22, 12, 0);
const KICKOFF = NOW + 3 * 60 * 60 * 1000;
const DATE = '2026-12-22';

async function useArchiveDir(t: Pick<TestContext, 'after'>): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-acca-'));
  const previous = process.env.MATCHSLIP_ACCA_TICKET_DIR;
  process.env.MATCHSLIP_ACCA_TICKET_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.MATCHSLIP_ACCA_TICKET_DIR;
    else process.env.MATCHSLIP_ACCA_TICKET_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

function qualifiedAssessment(
  marketId: string,
  pModel: number
): MarketFrameworkAssessment {
  return {
    marketId,
    selectionKey: '1X2-H',
    status: 'QUALIFIED',
    reasonCodes: [],
    confidence: 'Low',
    confidenceDowngrades: [],
    flags: [],
    pModel,
    pFair: pModel,
    pUsed: pModel,
    edge: 0,
    relativeEdge: 0,
    ev: 0.125,
    evStress: 0.125,
    pStress: pModel,
    fairOdds: 1 / pModel,
    oddsAgeSeconds: 60,
    marketComplete: true,
    benchmarkBook: 'Bet365',
    executionBook: 'Bet365',
    marketContext: null,
    value: {
      pModel,
      pFair: pModel,
      pUsed: pModel,
      edge: 0,
      edgeUsed: 0,
      relativeEdge: 0,
      ev: 0.125,
      pStress: pModel,
      evStress: 0.125,
      fairOdds: 1 / pModel,
      hardFail: [],
      outlier: false,
    },
  };
}

function pricedFixture(
  id: string,
  odds: number,
  fairProbability: number,
  overrides: Partial<Fixture> = {}
): Fixture {
  const market: MarketOption = {
    ...makeMarket(`${id}-1x2-h`, odds, '1X2', `${id} Win`),
    fairProbability,
    framework: qualifiedAssessment(`${id}-1x2-h`, 0.78),
  };
  return makeFixture({
    id,
    homeTeam: `${id} Homes`,
    awayTeam: `${id} Aways`,
    competition: `League ${id}`,
    status: 'Scheduled',
    statusShort: 'NS',
    awaitingResult: false,
    score: { home: null, away: null },
    matchDateIso: DATE,
    kickoffTimestamp: KICKOFF,
    pricedAt: new Date(NOW - 60_000).toISOString(),
    priceQuality: 'prematch',
    recommendedPickId: market.id,
    markets: [market],
    ...overrides,
  });
}

test('generated builder slips are saved per matchday with their filter names', async (t) => {
  await useArchiveDir(t);

  const fixtures = [
    pricedFixture('a', 1.35, 72),
    pricedFixture('b', 1.35, 72),
    pricedFixture('c', 1.35, 72),
    pricedFixture('d', 1.45, 70),
    pricedFixture('e', 1.45, 70),
    pricedFixture('f', 1.45, 70),
    pricedFixture('live', 1.45, 70, { priceQuality: 'live' }),
  ];

  const drafts = buildAccaTicketDrafts(fixtures, NOW);
  assert.ok(drafts.length > 0, 'expected at least one builder slip');
  assert.ok(
    drafts.every(
      (draft) =>
        draft.name.startsWith('Slate · ') &&
        draft.filters.strategy === draft.strategy &&
        draft.filters.marketTier === draft.marketTier &&
        draft.legs.every((leg) => leg.fixtureId !== 'live')
    )
  );
  assert.ok(
    drafts.some((draft) => draft.marketTier === 'conservative'),
    'expected a market conservative preset'
  );
  assert.ok(
    drafts.some((draft) => draft.filters.shape === 'market-balanced'),
    'expected a market balanced preset'
  );
  assert.ok(
    drafts.some((draft) => draft.name === 'Slate · Custom · Most Likely · 3.50+')
  );

  const result = await recordDailyAccaTickets(DATE, fixtures, NOW);
  assert.equal(result.added, drafts.length);
  assert.equal(result.updated, 0);

  const archive = await readAccaTicketArchive(DATE);
  assert.ok(archive);
  assert.equal(archive.dateIso, DATE);
  assert.equal(archive.tickets.length, drafts.length);
  assert.ok(
    archive.tickets.every(
      (ticket) =>
        ticket.dateIso === DATE &&
        ticket.name.startsWith('Slate · ') &&
        ticket.legCount === ticket.legs.length &&
        ticket.totalOdds > 1
    )
  );
  assert.deepEqual(await listAccaTicketArchiveDates(), [DATE]);

  // Repeated passes refresh the same snapshot instead of duplicating it.
  const again = await recordDailyAccaTickets(DATE, fixtures, NOW + 60_000);
  assert.equal(again.added, 0);
  assert.equal(again.updated, drafts.length);
  assert.equal(again.total, drafts.length);
  const refreshed = await readAccaTicketArchive(DATE);
  assert.equal(refreshed?.tickets.length, drafts.length);
  assert.equal(refreshed?.tickets[0].firstSeenAt, archive.tickets[0].firstSeenAt);
  assert.equal(refreshed?.tickets[0].generatedAt, archive.tickets[0].generatedAt);
});

test('archive skips empty drafts, keeps dates apart and does not touch live fixtures', async (t) => {
  await useArchiveDir(t);

  const liveOnly = [pricedFixture('live', 1.45, 70, { priceQuality: 'live' })];
  assert.deepEqual(buildAccaTicketDrafts(liveOnly, NOW), []);
  const empty = await recordDailyAccaTickets(DATE, liveOnly, NOW);
  assert.equal(empty.added, 0);
  assert.equal(await readAccaTicketArchive(DATE), null);

  const draft = buildAccaTicketDrafts(
    [
      pricedFixture('a', 1.35, 72),
      pricedFixture('b', 1.35, 72),
      pricedFixture('c', 1.35, 72),
    ],
    NOW
  )[0];
  assert.ok(draft);

  const result = await recordAccaTickets(
    DATE,
    [draft, { ...draft, legs: [] }],
    NOW
  );
  assert.equal(result.added, 1);
  assert.equal(result.skipped, 1);

  const otherDate = '2026-12-23';
  await recordAccaTickets(otherDate, [draft], NOW);
  assert.deepEqual(await listAccaTicketArchiveDates(), [otherDate, DATE]);
  const first = await readAccaTicketArchive(DATE);
  const second = await readAccaTicketArchive(otherDate);
  assert.equal(first?.tickets[0].dateIso, DATE);
  assert.equal(second?.tickets[0].dateIso, otherDate);
});
