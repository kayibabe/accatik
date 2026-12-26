import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  archivedSlateNeedsRecapture,
  isFixtureFinal,
  isSlateSettled,
  mergeArchivedMarketAdditions,
  mergeArchivedPrices,
  readArchivedSlate,
  recaptureFixturePrices,
  writeArchivedSlate,
} from './slateArchive.ts';
import { appendFeaturedPickSnapshots } from '../../src/utils/featuredPickSnapshot.ts';
import { makeFixture, makeMarket } from '../../src/utils/testFactories.ts';

const HOUR = 1000 * 60 * 60;
const NOW = Date.UTC(2026, 10, 17, 20, 0);

function priced(id: string, overrides = {}) {
  return makeFixture({
    id,
    status: 'Scheduled',
    score: { home: null, away: null },
    kickoffTimestamp: NOW + HOUR,
    markets: [
      makeMarket(`${id}-1x2-h`, 1.6, '1X2', 'Home Win'),
      makeMarket(`${id}-ou-25`, 1.9, 'Goals', 'Over 2.5 Goals'),
    ],
    recommendedPickId: `${id}-1x2-h`,
    ...overrides,
  });
}

test('a future matchday is not settled', () => {
  assert.equal(isFixtureFinal(priced('a'), NOW), false);
  assert.equal(isSlateSettled([priced('a'), priced('b')], NOW), false);
});

test('a finished matchday is settled', () => {
  const finished = priced('a', {
    status: 'Finished',
    statusShort: 'FT',
    score: { home: 2, away: 1 },
  });
  assert.equal(isSlateSettled([finished], NOW), true);
});

test('a finished fixture without a published score is not settled', () => {
  const finished = priced('a', {
    status: 'Finished',
    statusShort: 'FT',
    score: { home: null, away: null },
  });
  assert.equal(isFixtureFinal(finished, NOW), false);
  // The grace window still seals a feed that never publishes the score.
  const stale = priced('a', {
    status: 'Finished',
    statusShort: 'FT',
    score: { home: null, away: null },
    kickoffTimestamp: NOW - 40 * HOUR,
  });
  assert.equal(isFixtureFinal(stale, NOW), true);
});

test('a void fixture is final even without a score', () => {
  const voided = priced('a', {
    status: 'Void',
    statusShort: 'PST',
    score: { home: null, away: null },
  });
  assert.equal(isFixtureFinal(voided, NOW), true);
});

test('a match the feed never resolved is sealed after the grace window', () => {
  const stale = priced('a', {
    status: 'Scheduled',
    awaitingResult: true,
    kickoffTimestamp: NOW - 40 * HOUR,
  });
  assert.equal(isFixtureFinal(stale, NOW), true);
});

test('an empty slate is never treated as settled', () => {
  assert.equal(isSlateSettled([], NOW), false);
});

test('an archived slate with stale scheduled prices is auto-recaptured', () => {
  const archived = {
    dateIso: '2026-11-17',
    capturedAt: new Date(NOW - 9 * HOUR).toISOString(),
    updatedAt: new Date(NOW - 9 * HOUR).toISOString(),
    fixtures: [priced('a', { pricedAt: new Date(NOW - 9 * HOUR).toISOString() })],
  };
  assert.equal(archivedSlateNeedsRecapture(archived, NOW), true);
});

test('an archived slate within the odds age limit is served as captured', () => {
  const archived = {
    dateIso: '2026-11-17',
    capturedAt: new Date(NOW - 7 * HOUR).toISOString(),
    updatedAt: new Date(NOW - 7 * HOUR).toISOString(),
    fixtures: [priced('a', { pricedAt: new Date(NOW - 7 * HOUR).toISOString() })],
  };
  assert.equal(archivedSlateNeedsRecapture(archived, NOW), false);
});

test('a settled matchday is never auto-recaptured', () => {
  const archived = {
    dateIso: '2026-11-17',
    capturedAt: new Date(NOW - 12 * HOUR).toISOString(),
    updatedAt: new Date(NOW - 12 * HOUR).toISOString(),
    fixtures: [
      priced('a', {
        status: 'Finished',
        statusShort: 'FT',
        score: { home: 2, away: 1 },
        pricedAt: new Date(NOW - 12 * HOUR).toISOString(),
      }),
    ],
  };
  assert.equal(archivedSlateNeedsRecapture(archived, NOW), false);
});

test('auto-recapture leaves already kicked-off price blocks alone', () => {
  const archived = {
    dateIso: '2026-11-17',
    capturedAt: new Date(NOW - 12 * HOUR).toISOString(),
    updatedAt: new Date(NOW - 12 * HOUR).toISOString(),
    fixtures: [
      priced('a', {
        status: 'Live',
        statusShort: '1H',
        score: { home: 0, away: 0 },
        pricedAt: new Date(NOW - 12 * HOUR).toISOString(),
      }),
    ],
  };
  assert.equal(archivedSlateNeedsRecapture(archived, NOW), false);
});

test('a fresh fixture price rescues a stale archive stamp only for that check', () => {
  const archived = {
    dateIso: '2026-11-17',
    capturedAt: new Date(NOW - 12 * HOUR).toISOString(),
    updatedAt: new Date(NOW - HOUR).toISOString(),
    fixtures: [priced('a', { pricedAt: new Date(NOW - HOUR).toISOString() })],
  };
  assert.equal(archivedSlateNeedsRecapture(archived, NOW), false);
});

test('a kicked-off fixture keeps the prices it was archived with', () => {
  const archived = priced('a', {
    recommendedPickId: 'a-ou-25',
    priceQuality: 'prematch',
    modelXgHome: 1.1,
    modelXgAway: 1.6,
    leagueId: 123,
    leagueSeason: 2026,
    homeTeamId: 10,
    awayTeamId: 11,
    positionHome: 4,
    positionAway: 11,
    standingsAt: '2026-11-21T07:00:00.000Z',
  });
  const fresh = priced('a', {
    status: 'Finished',
    statusShort: 'FT',
    score: { home: 1, away: 1 },
    markets: [makeMarket('a-1x2-h', 1.2, '1X2', 'Home Win')],
    recommendedPickId: 'a-1x2-h',
    priceQuality: 'live',
  });

  const [merged] = mergeArchivedPrices([archived], [fresh]);

  assert.deepEqual(
    merged.markets.map((m) => m.id),
    ['a-1x2-h', 'a-ou-25']
  );
  assert.equal(merged.recommendedPickId, 'a-ou-25');
  assert.equal(merged.status, 'Finished');
  assert.equal(merged.score?.home, 1);
  assert.equal(merged.priceQuality, 'prematch');
  assert.equal(merged.modelXgHome, 1.1);
  assert.equal(merged.modelXgAway, 1.6);
  assert.equal(merged.leagueId, 123);
  assert.equal(merged.positionHome, 4);
  assert.equal(merged.positionAway, 11);
  assert.equal(merged.standingsAt, '2026-11-21T07:00:00.000Z');
});

test('an explicit recapture replaces kicked-off prices and restamps them', () => {
  const archived = priced('a', {
    status: 'Finished',
    score: { home: 1, away: 1 },
    recommendedPickId: 'a-ou-25',
    priceQuality: 'prematch',
    pricedAt: '2026-11-21T08:18:00.000Z',
    modelDataAt: '2026-11-21T08:00:00.000Z',
    modelAdvice: 'Home',
    modelXgHome: 1.42,
    modelXgAway: 0.87,
    leagueId: 123,
    leagueSeason: 2026,
    homeTeamId: 10,
    awayTeamId: 11,
    positionHome: 2,
    positionAway: 9,
    standingsAt: '2026-11-21T07:00:00.000Z',
  });
  const fresh = priced('a', {
    status: 'Finished',
    score: { home: 1, away: 1 },
    markets: [makeMarket('a-1x2-a', 1.25, '1X2', 'Away Win')],
    recommendedPickId: 'a-1x2-a',
    priceQuality: 'live',
    formHome: '—',
  });

  const [recaptured] = recaptureFixturePrices([fresh], [archived], NOW);

  assert.deepEqual(
    recaptured.markets.map((market) => market.id),
    ['a-1x2-a']
  );
  assert.equal(recaptured.recommendedPickId, 'a-1x2-a');
  assert.equal(recaptured.priceQuality, 'live');
  assert.equal(recaptured.pricedAt, new Date(NOW).toISOString());
  assert.equal(recaptured.modelDataAt, archived.modelDataAt);
  assert.equal(recaptured.modelAdvice, archived.modelAdvice);
  assert.equal(recaptured.formHome, archived.formHome);
  assert.equal(recaptured.modelXgHome, 1.42);
  assert.equal(recaptured.modelXgAway, 0.87);
  assert.equal(recaptured.leagueId, 123);
  assert.equal(recaptured.positionHome, 2);
  assert.equal(recaptured.positionAway, 9);
  assert.equal(recaptured.standingsAt, '2026-11-21T07:00:00.000Z');
});

test('recapture carries the captured pick history into the new price era', () => {
  const archived = appendFeaturedPickSnapshots([priced('a')], NOW)[0];
  const fresh = priced('a', {
    markets: [makeMarket('a-1x2-a', 1.35, '1X2', 'Away Win')],
    recommendedPickId: 'a-1x2-a',
  });

  const [recaptured] = recaptureFixturePrices([fresh], [archived], NOW + HOUR);
  assert.equal(recaptured.featuredPickSnapshots?.length, 5);

  const [merged] = mergeArchivedPrices([archived], [fresh]);
  assert.equal(merged.featuredPickSnapshots?.length, 5);
});

test('recapture leaves an unpriced fixture unstamped', () => {
  const fresh = priced('a', { markets: [], recommendedPickId: '' });
  const [recaptured] = recaptureFixturePrices([fresh], [], NOW);
  assert.equal(recaptured.pricedAt, undefined);
});

test('a scheduled fixture still takes the fresh book', () => {
  const archived = priced('a');
  const fresh = priced('a', {
    markets: [makeMarket('a-1x2-h', 1.75, '1X2', 'Home Win')],
    recommendedPickId: 'a-1x2-h',
  });

  const [merged] = mergeArchivedPrices([archived], [fresh]);
  assert.equal(merged.markets[0].odds, 1.75);
});

test('a scheduled fixture keeps its archived prices when the fresh book is empty', () => {
  const archived = priced('a', {
    pricedAt: '2026-11-17T08:00:00.000Z',
    priceQuality: 'prematch',
    bookmakerName: 'Archived Book',
  });
  const fresh = priced('a', {
    markets: [],
    allMarkets: [],
    recommendedPickId: '',
    bookmakerName: undefined,
    hasLiveOdds: false,
    pricedAt: undefined,
    priceQuality: 'unknown',
  });

  const [merged] = mergeArchivedPrices([archived], [fresh]);

  assert.equal(merged.status, 'Scheduled');
  assert.deepEqual(merged.markets, archived.markets);
  assert.deepEqual(merged.allMarkets, archived.markets);
  assert.equal(merged.recommendedPickId, archived.recommendedPickId);
  assert.equal(merged.bookmakerName, 'Archived Book');
  assert.equal(merged.hasLiveOdds, archived.hasLiveOdds);
  assert.equal(merged.pricedAt, archived.pricedAt);
  assert.equal(merged.priceQuality, 'prematch');
});

test('a fixture archived without prices accepts the fresh book', () => {
  const archived = priced('a', {
    status: 'Finished',
    markets: [],
    recommendedPickId: '',
  });
  const fresh = priced('a', { status: 'Finished' });

  const [merged] = mergeArchivedPrices([archived], [fresh]);
  assert.equal(merged.markets.length, 2);
});

test('fixtures that were not archived pass through untouched', () => {
  const fresh = priced('new');
  const [merged] = mergeArchivedPrices([], [fresh]);
  assert.equal(merged, fresh);
});

test('an older capture cannot overwrite a newer archived price era', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qwantej-slate-write-'));
  const previous = process.env.QWANTEJ_ARCHIVE_DIR;
  process.env.QWANTEJ_ARCHIVE_DIR = dir;
  const dateIso = '2026-11-17';
  const newer = priced('a', {
    markets: [makeMarket('new-price', 2, '1X2', 'New Price')],
    recommendedPickId: 'new-price',
  });
  const older = priced('a', {
    markets: [makeMarket('old-price', 1.8, '1X2', 'Old Price')],
    recommendedPickId: 'old-price',
  });

  try {
    assert.equal(
      await writeArchivedSlate({
        dateIso,
        capturedAt: '2026-11-17T10:00:00.000Z',
        updatedAt: '2026-11-17T10:05:00.000Z',
        fixtures: [newer],
      }),
      true
    );
    assert.equal(
      await writeArchivedSlate({
        dateIso,
        capturedAt: '2026-11-17T09:00:00.000Z',
        updatedAt: '2026-11-17T10:06:00.000Z',
        fixtures: [older],
      }),
      false
    );

    const archived = await readArchivedSlate(dateIso);
    assert.equal(archived?.capturedAt, '2026-11-17T10:00:00.000Z');
    assert.equal(archived?.fixtures[0].recommendedPickId, 'new-price');
  } finally {
    if (previous === undefined) delete process.env.QWANTEJ_ARCHIVE_DIR;
    else process.env.QWANTEJ_ARCHIVE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a result overlay must match the archive revision it originally read', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qwantej-slate-revision-'));
  const previous = process.env.QWANTEJ_ARCHIVE_DIR;
  process.env.QWANTEJ_ARCHIVE_DIR = dir;
  const dateIso = '2026-11-17';
  const capturedAt = '2026-11-17T08:00:00.000Z';
  const live = priced('a', {
    status: 'Live',
    score: { home: 0, away: 0 },
  });
  const finished = priced('a', {
    status: 'Finished',
    score: { home: 2, away: 1 },
  });

  try {
    await writeArchivedSlate({
      dateIso,
      capturedAt,
      updatedAt: '2026-11-17T10:00:00.000Z',
      fixtures: [live],
    });
    assert.equal(
      await writeArchivedSlate(
        {
          dateIso,
          capturedAt,
          updatedAt: '2026-11-17T10:05:00.000Z',
          fixtures: [finished],
        },
        { expectedUpdatedAt: '2026-11-17T10:00:00.000Z' }
      ),
      true
    );

    // This slower request also read 10:00, but finishes after the first update.
    assert.equal(
      await writeArchivedSlate(
        {
          dateIso,
          capturedAt,
          updatedAt: '2026-11-17T10:06:00.000Z',
          fixtures: [live],
        },
        { expectedUpdatedAt: '2026-11-17T10:00:00.000Z' }
      ),
      false
    );

    const archived = await readArchivedSlate(dateIso);
    assert.equal(archived?.updatedAt, '2026-11-17T10:05:00.000Z');
    assert.equal(archived?.fixtures[0].status, 'Finished');
    assert.equal(archived?.fixtures[0].score?.home, 2);
  } finally {
    if (previous === undefined) delete process.env.QWANTEJ_ARCHIVE_DIR;
    else process.env.QWANTEJ_ARCHIVE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('market backfill appends new lines to allMarkets and keeps the frozen pick', () => {
  const archived = priced('a', {
    recommendedPickId: 'a-ou-25',
    pricedAt: '2026-11-17T08:00:00.000Z',
    priceQuality: 'prematch',
    allMarkets: [
      makeMarket('a-1x2-h', 1.6, '1X2', 'Home Win'),
      makeMarket('a-ou-25', 1.9, 'Goals', 'Over 2.5 Goals'),
    ],
  });
  const fresh = priced('a', {
    markets: [makeMarket('a-1x2-h', 1.4, '1X2', 'Home Win')],
    allMarkets: [
      makeMarket('a-1x2-h', 1.4, '1X2', 'Home Win'),
      makeMarket('a-ou-25', 1.7, 'Goals', 'Over 2.5 Goals'),
      makeMarket('a-ou-35', 2.3, 'Goals', 'Over 3.5 Goals'),
      makeMarket(
        'a-ou-1h-15',
        1.85,
        'Goals',
        'Over 1.5 Goals (1st Half)'
      ),
    ],
    recommendedPickId: 'a-1x2-h',
  });

  const [merged] = mergeArchivedMarketAdditions([archived], [fresh]);

  assert.deepEqual(
    merged.allMarkets?.map((market) => [market.id, market.odds]),
    [
      ['a-1x2-h', 1.6],
      ['a-ou-25', 1.9],
      ['a-ou-35', 2.3],
      ['a-ou-1h-15', 1.85],
    ]
  );
  // Frozen headline shortlist, pick, price era and quality stay untouched.
  assert.deepEqual(merged.markets, archived.markets);
  assert.equal(merged.recommendedPickId, 'a-ou-25');
  assert.equal(merged.pricedAt, archived.pricedAt);
  assert.equal(merged.priceQuality, 'prematch');
});

test('market backfill never invents a historical pick for an unpriced archive', () => {
  const archived = priced('a', {
    markets: [],
    recommendedPickId: '',
    priceQuality: 'unknown',
  });
  const fresh = priced('a');

  const [merged] = mergeArchivedMarketAdditions([archived], [fresh]);

  assert.equal(merged, archived);
  assert.equal(merged.recommendedPickId, '');
  assert.equal(merged.priceQuality, 'unknown');
});

test('market backfill leaves fixtures the fresh feed did not quote untouched', () => {
  const archived = priced('a');
  const fresh = priced('b');

  const [merged] = mergeArchivedMarketAdditions([archived], [fresh]);

  assert.equal(merged, archived);
});
