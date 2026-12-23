import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Fixture, MarketOption } from '../../src/types/fixtures.ts';
import { makeFixture, makeLeg, makeMarket } from '../../src/utils/testFactories.ts';
import {
  readArchivedSlate,
  writeArchivedSlate,
} from './slateArchive.ts';
import {
  resetSettlementCooldowns,
  settlePendingResults,
} from './resultSettlement.ts';
import { readLedger, recordRoiShadowTickets, recordShadowTickets } from './ticketLedger.ts';
import {
  buildDecisionRecords,
  clearDecisionLogCache,
  readDecisionFile,
  writeDecisionRecords,
} from './frameworkDecisionLog.ts';

const HOUR = 1000 * 60 * 60;
const NOW = Date.UTC(2026, 10, 17, 20, 0);
const DATE = '2026-11-17';

function qualified(market: MarketOption): MarketOption {
  return {
    ...market,
    fairProbability: 75,
    framework: {
      marketId: market.id,
      selectionKey: 'GOALS-O2.5',
      status: 'QUALIFIED',
      reasonCodes: [],
      pModel: 0.75,
      pFair: 0.75,
      pUsed: 0.75,
      edge: 0,
      relativeEdge: 0,
      ev: 0.125,
      evStress: 0.125,
      pStress: 0.75,
      fairOdds: 1 / 0.75,
      confidence: 'Low',
      confidenceDowngrades: [],
      flags: [],
      marketContext: null,
      oddsAgeSeconds: 60,
      marketComplete: true,
      benchmarkBook: 'Bet365',
      executionBook: 'Bet365',
      value: null,
    },
  };
}

interface TempEnv {
  archive: string;
  scans: string;
  ledger: string;
  decisions: string;
}

/** Isolates archive, scan, ledger and decision paths from real data. */
async function withTempDirs<T>(
  run: (env: TempEnv) => Promise<T>
): Promise<T> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-settle-'));
  const env: TempEnv = {
    archive: path.join(root, 'slates'),
    scans: path.join(root, 'o25-scans'),
    ledger: path.join(root, 'ledger'),
    decisions: path.join(root, 'framework-decisions'),
  };
  const previous = {
    archive: process.env.MATCHSLIP_ARCHIVE_DIR,
    scans: process.env.MATCHSLIP_O25_SCAN_DIR,
    ledger: process.env.MATCHSLIP_LEDGER_DIR,
    decisions: process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR,
  };
  process.env.MATCHSLIP_ARCHIVE_DIR = env.archive;
  process.env.MATCHSLIP_O25_SCAN_DIR = env.scans;
  process.env.MATCHSLIP_LEDGER_DIR = env.ledger;
  process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = env.decisions;
  resetSettlementCooldowns();
  clearDecisionLogCache();

  try {
    return await run(env);
  } finally {
    resetSettlementCooldowns();
    clearDecisionLogCache();
    if (previous.archive === undefined) delete process.env.MATCHSLIP_ARCHIVE_DIR;
    else process.env.MATCHSLIP_ARCHIVE_DIR = previous.archive;
    if (previous.scans === undefined) delete process.env.MATCHSLIP_O25_SCAN_DIR;
    else process.env.MATCHSLIP_O25_SCAN_DIR = previous.scans;
    if (previous.ledger === undefined) delete process.env.MATCHSLIP_LEDGER_DIR;
    else process.env.MATCHSLIP_LEDGER_DIR = previous.ledger;
    if (previous.decisions === undefined)
      delete process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR;
    else process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = previous.decisions;
    await fs.rm(root, { recursive: true, force: true });
  }
}

function liveFixture(id: string, overrides: Partial<Fixture> = {}): Fixture {
  return makeFixture({
    id,
    status: 'Live',
    statusShort: '2H',
    score: { home: 1, away: 0, halftimeHome: 0, halftimeAway: 0 },
    kickoffTimestamp: NOW - HOUR,
    markets: [makeMarket(`${id}-ou-25`, 1.9, 'Goals', 'Over 2.5 Goals')],
    recommendedPickId: `${id}-ou-25`,
    ...overrides,
  });
}

function finishedFixture(id: string): Fixture {
  return makeFixture({
    id,
    status: 'Finished',
    statusShort: 'FT',
    score: { home: 2, away: 1, halftimeHome: 1, halftimeAway: 0 },
    kickoffTimestamp: NOW - HOUR,
    markets: [makeMarket(`${id}-ou-25`, 1.2, 'Goals', 'Over 2.5 Goals')],
    recommendedPickId: `${id}-ou-25`,
  });
}

test('the sweep captures a fresh close inside the kickoff window', async () => {
  await withTempDirs(async () => {
    const soon = makeFixture({
      id: '4004',
      status: 'Scheduled',
      statusShort: 'NS',
      awaitingResult: false,
      score: { home: null, away: null },
      kickoffTimestamp: NOW + 20 * 60 * 1000,
      pricedAt: new Date(NOW - 30 * 60 * 1000).toISOString(),
      priceQuality: 'prematch',
      markets: [makeMarket('4004-ou-25', 1.9, 'Goals', 'Over 2.5 Goals')],
      recommendedPickId: '4004-ou-25',
    });
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [soon],
    });

    const leg = makeLeg('4004', '4004-ou-25', 1.9, {
      marketLabel: 'Over 2.5 Goals',
      marketType: 'Goals',
      fairProbability: 75,
    });
    await recordRoiShadowTickets(
      DATE,
      [soon],
      [
        {
          strategy: 'goals',
          label: 'closing test',
          targetOdds: 2,
          maxLegs: 2,
          legs: [leg],
        },
      ],
      NOW
    );

    const fetched: string[] = [];
    const result = await settlePendingResults({
      nowMs: NOW,
      settleScans: false,
      fetchFixtures: async () => [],
      captureClosing: true,
      fetchClosingOdds: async (fixture) => {
        fetched.push(fixture.id);
        return [makeMarket(`${fixture.id}-ou-25`, 1.8, 'Goals', 'Over 2.5 Goals')];
      },
    });

    assert.deepEqual(fetched, ['4004']);
    assert.equal(result.closingQuotes, 1);
    assert.ok(result.closingTickets > 0);
    const saved = (await readLedger()).tickets
      .flatMap((ticket) => ticket.legs)
      .find((entry) => entry.marketId === '4004-ou-25');
    assert.equal(saved?.closingOdds, 1.8);
  });
});

test('a live match settles in the archive without replacing frozen prices', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [liveFixture('1001')],
    });

    let published: Fixture[] = [];
    const result = await settlePendingResults({
      nowMs: NOW,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async (ids, dateIso) => {
        assert.deepEqual(ids, ['1001']);
        assert.equal(dateIso, DATE);
        return [finishedFixture('1001')];
      },
      onFixturesUpdated: (_dateIso, fixtures) => {
        published = fixtures;
      },
    });

    assert.deepEqual(result.checkedDates, [DATE]);
    assert.deepEqual(result.changedDates, [DATE]);
    assert.equal(result.finished, 1);
    assert.equal(result.requests, 1);
    assert.deepEqual(result.errors, []);

    const archived = await readArchivedSlate(DATE);
    assert.equal(archived?.fixtures[0].status, 'Finished');
    assert.equal(archived?.fixtures[0].score?.home, 2);
    assert.equal(archived?.fixtures[0].score?.away, 1);
    // Prices and picks stay exactly as the slip was built against them.
    assert.equal(archived?.fixtures[0].markets[0].odds, 1.9);
    assert.equal(archived?.fixtures[0].recommendedPickId, '1001-ou-25');
    assert.equal(archived?.updatedAt, new Date(NOW).toISOString());

    assert.equal(published.length, 1);
    assert.equal(published[0].status, 'Finished');
  });
});

test('the sweep writes the final outcome onto the system-pick decision', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [liveFixture('1001')],
    });

    const decisionFixture = makeFixture({
      id: '1001',
      matchDateIso: DATE,
      status: 'Scheduled',
      statusShort: 'NS',
      score: { home: null, away: null },
      kickoffTimestamp: NOW + HOUR,
      markets: [
        qualified(makeMarket('1001-ou-25', 1.9, 'Goals', 'Over 2.5 Goals')),
      ],
    });
    await writeDecisionRecords(
      DATE,
      buildDecisionRecords([decisionFixture], NOW),
      NOW
    );

    const result = await settlePendingResults({
      nowMs: NOW,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => [finishedFixture('1001')],
    });

    assert.equal(result.settledOutcomes, 1);
    clearDecisionLogCache();
    const file = await readDecisionFile(DATE, NOW + 1000);
    assert.equal(file?.decisions[0].outcome?.settlement, 'Win');
    assert.deepEqual(file?.decisions[0].outcome?.score, {
      home: 2,
      away: 1,
    });
  });
});

test('a finished fixture with no published score is asked again', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [
        makeFixture({
          id: '2002',
          status: 'Finished',
          statusShort: 'FT',
          score: { home: null, away: null },
          kickoffTimestamp: NOW - HOUR,
        }),
      ],
    });

    let called = 0;
    const result = await settlePendingResults({
      nowMs: NOW,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => {
        called += 1;
        return [finishedFixture('2002')];
      },
    });

    assert.equal(called, 1);
    assert.equal(result.finished, 1);
    const archived = await readArchivedSlate(DATE);
    assert.equal(archived?.fixtures[0].score?.home, 2);
  });
});

test('a live date is not hammered on every tick, but force bypasses the cooldown', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [liveFixture('3003')],
    });

    let calls = 0;
    const fetchFixtures = async () => {
      calls += 1;
      return [liveFixture('3003')];
    };

    const first = await settlePendingResults({
      nowMs: NOW,
      settleTickets: false,
      settleScans: false,
      fetchFixtures,
    });
    assert.deepEqual(first.checkedDates, [DATE]);
    assert.equal(calls, 1);

    // Ten seconds later the live-match cooldown (one minute) still holds.
    const second = await settlePendingResults({
      nowMs: NOW + 10_000,
      settleTickets: false,
      settleScans: false,
      fetchFixtures,
    });
    assert.deepEqual(second.checkedDates, []);
    assert.equal(calls, 1);
    assert.equal(second.requests, 0);

    const forced = await settlePendingResults({
      nowMs: NOW + 10_000,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures,
    });
    assert.deepEqual(forced.checkedDates, [DATE]);
    assert.equal(calls, 2);
  });
});

test('a failed sweep retries immediately and only success starts the cooldown', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [liveFixture('4004')],
    });

    let calls = 0;
    const first = await settlePendingResults({
      nowMs: NOW,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => {
        calls += 1;
        throw new Error('temporary network failure');
      },
    });
    assert.deepEqual(first.checkedDates, [DATE]);
    assert.equal(first.requests, 0);
    assert.match(first.errors[0], /temporary network failure/);

    const second = await settlePendingResults({
      nowMs: NOW + 10_000,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => {
        calls += 1;
        return [liveFixture('4004')];
      },
    });
    assert.deepEqual(second.checkedDates, [DATE]);
    assert.equal(second.requests, 1);
    assert.equal(calls, 2);

    const third = await settlePendingResults({
      nowMs: NOW + 20_000,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => {
        calls += 1;
        return [liveFixture('4004')];
      },
    });
    assert.deepEqual(third.checkedDates, []);
    assert.equal(calls, 2);
  });
});

test('the sweep captures closing quotes for open tickets without a page view', async () => {
  // CLV used to depend on someone opening the matchday before kickoff; the
  // sweep must observe the closing line on its own for every open ticket.
  await withTempDirs(async () => {
    const kickoff = NOW + 2 * HOUR;
    const at = (odds: number, capturedMs = NOW - HOUR) =>
      ['6006', '7007'].map((id) =>
        makeFixture({
          id,
          status: 'Scheduled',
          statusShort: 'NS',
          awaitingResult: false,
          score: { home: null, away: null },
          kickoffTimestamp: kickoff,
          pricedAt: new Date(capturedMs).toISOString(),
          priceQuality: 'prematch',
          markets: [qualified(makeMarket(`${id}-ou-25`, odds, 'Goals', 'Over 2.5 Goals'))],
          recommendedPickId: `${id}-ou-25`,
        })
      );

    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: at(1.5),
    });

    // The engine records open shadow tickets at the original price.
    const recorded = await recordShadowTickets(DATE, at(1.5), NOW);
    assert.ok(recorded.added > 0, 'expected open shadow tickets');

    // The market shortens to 1.40 before kickoff and nobody opens the page.
    await writeArchivedSlate({
      dateIso: DATE,
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: new Date(NOW + 30 * 60 * 1000).toISOString(),
      fixtures: at(1.4, NOW + 30 * 60 * 1000),
    });

    await settlePendingResults({
      nowMs: NOW + 30 * 60 * 1000,
      force: true,
      settleScans: false,
      // Nothing has kicked off, so the feed is never touched; the stub only
      // satisfies the API-key guard.
      fetchFixtures: async () => [],
    });

    const tickets = (await readLedger()).tickets.filter(
      (ticket) => ticket.dateIso === DATE
    );
    assert.ok(tickets.length > 0);
    for (const ticket of tickets) {
      assert.equal(ticket.status, 'Pending', 'still open before kickoff');
      for (const leg of ticket.legs) {
        assert.equal(leg.closingOdds, 1.4, 'closing quote captured by the sweep');
      }
      assert.ok(
        (ticket.clvPct ?? 0) > 0,
        'shortening prices produce positive CLV once the closing quote lands'
      );
    }
  });
});

test('a future or long-sealed matchday is left alone', async () => {
  await withTempDirs(async () => {
    await writeArchivedSlate({
      dateIso: '2026-11-18',
      capturedAt: '2026-11-17T16:00:00.000Z',
      updatedAt: '2026-11-17T16:00:00.000Z',
      fixtures: [
        makeFixture({
          id: '4004',
          status: 'Scheduled',
          score: { home: null, away: null },
          kickoffTimestamp: NOW + 2 * HOUR,
        }),
      ],
    });
    await writeArchivedSlate({
      dateIso: '2026-11-15',
      capturedAt: '2026-11-15T16:00:00.000Z',
      updatedAt: '2026-11-15T16:00:00.000Z',
      fixtures: [
        makeFixture({
          id: '5005',
          status: 'Scheduled',
          awaitingResult: true,
          score: { home: null, away: null },
          kickoffTimestamp: NOW - 40 * HOUR,
        }),
      ],
    });

    let calls = 0;
    const result = await settlePendingResults({
      nowMs: NOW,
      force: true,
      settleTickets: false,
      settleScans: false,
      fetchFixtures: async () => {
        calls += 1;
        return [];
      },
    });

    assert.equal(calls, 0);
    assert.deepEqual(result.checkedDates, []);
  });
});
