import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFixture, makeMarket } from '../../src/utils/testFactories.ts';
import { computeSlateFilterPerformance } from './slateFilterPerformance.ts';

async function useArchiveDir(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-slate-filters-'));
  const previous = process.env.MATCHSLIP_ARCHIVE_DIR;
  process.env.MATCHSLIP_ARCHIVE_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.MATCHSLIP_ARCHIVE_DIR;
    else process.env.MATCHSLIP_ARCHIVE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

test('slate filter replay uses prematch prices, excludes invalid DNB and separates angles from tiles', async (t) => {
  const dir = await useArchiveDir(t);
  const homeWin = makeMarket('a-1x2-h', 2, '1X2', 'Alpha Win');
  homeWin.fairProbability = 60;
  const over15 = makeMarket('a-ou-15', 1.5, 'Goals', 'Over 1.5 Goals');
  over15.fairProbability = 80;
  const awayWin = makeMarket('a-1x2-a', 3, '1X2', 'Beta Win');
  awayWin.fairProbability = 25;
  const falseDnb = makeMarket(
    'a-dnb-h',
    1.2,
    'Draw No Bet',
    'Alpha DNB'
  );
  falseDnb.fairProbability = 95;

  const won = makeFixture({
    id: 'a',
    homeTeam: 'Alpha',
    awayTeam: 'Beta',
    matchDateIso: '2026-01-01',
    status: 'Finished',
    score: { home: 2, away: 1 },
    priceQuality: 'prematch',
    recommendedPickId: 'a-1x2-h',
    markets: [homeWin, over15, awayWin, falseDnb],
    allMarkets: [homeWin, over15, awayWin, falseDnb],
  });

  const secondHome = makeMarket('b-1x2-h', 3, '1X2', 'Gamma Win');
  secondHome.fairProbability = 30;
  const secondOver = makeMarket('b-ou-15', 1.7, 'Goals', 'Over 1.5 Goals');
  secondOver.fairProbability = 72;
  const secondAway = makeMarket('b-1x2-a', 1.6, '1X2', 'Delta Win');
  secondAway.fairProbability = 65;
  const lost = makeFixture({
    id: 'b',
    homeTeam: 'Gamma',
    awayTeam: 'Delta',
    matchDateIso: '2026-01-02',
    status: 'Finished',
    score: { home: 0, away: 1 },
    priceQuality: 'prematch',
    recommendedPickId: 'b-1x2-h',
    markets: [secondHome, secondOver, secondAway],
    allMarkets: [secondHome, secondOver, secondAway],
  });

  const live = makeFixture({
    id: 'live',
    priceQuality: 'live',
    markets: [homeWin, over15],
    allMarkets: [homeWin, over15],
  });

  for (const [dateIso, fixtures] of [
    ['2026-01-01', [won]],
    ['2026-01-02', [lost, live]],
  ] as const) {
    await fs.writeFile(
      path.join(dir, `${dateIso}.json`),
      JSON.stringify({
        dateIso,
        capturedAt: `${dateIso}T10:00:00.000Z`,
        updatedAt: `${dateIso}T22:00:00.000Z`,
        fixtures,
      })
    );
  }

  const result = await computeSlateFilterPerformance(true);
  assert.equal(result.sampleFixtures, 2);
  assert.equal(result.sampleDates, 2);
  assert.equal(result.excludedDnbFixtures, 1);

  const balanced70 = result.angleRows.find(
    (row) => row.threshold === 70 && row.strategy === 'balanced'
  )!;
  assert.deepEqual(
    {
      fixtures: balanced70.fixtures,
      settled: balanced70.settled,
      wins: balanced70.wins,
      losses: balanced70.losses,
      netPnl: balanced70.netPnl,
      anglePicksAtThreshold: balanced70.anglePicksAtThreshold,
    },
    {
      fixtures: 2,
      settled: 2,
      wins: 1,
      losses: 1,
      netPnl: 0,
      anglePicksAtThreshold: 0,
    }
  );

  const over70 = result.selectionRows.find(
    (row) => row.threshold === 70 && row.key.endsWith('GOALS-O1.5')
  )!;
  assert.deepEqual(
    {
      settled: over70.settled,
      wins: over70.wins,
      losses: over70.losses,
      netPnl: over70.netPnl,
      roi: over70.roi,
    },
    {
      settled: 2,
      wins: 1,
      losses: 1,
      netPnl: -0.5,
      roi: -25,
    }
  );

  const balanced80 = result.angleRows.find(
    (row) => row.threshold === 80 && row.strategy === 'balanced'
  )!;
  assert.equal(balanced80.fixtures, 1);
  assert.equal(balanced80.settled, 1);
  assert.equal(balanced80.anglePicksAtThreshold, 0);
});
