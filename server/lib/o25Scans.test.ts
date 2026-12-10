import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { O25ScanRow } from '../../src/types/o25.ts';
import { makeFixture, makeMarket } from '../../src/utils/testFactories.ts';
import type { ArchivedSlate } from './slateArchive.ts';
import {
  getO25Scans,
  listO25Scans,
  settleO25Row,
  settleSavedO25Scans,
} from './o25Scans.ts';

function scanPayload(generatedAt: string, qualifying: number) {
  return {
    generatedAt,
    criteria: {
      selectionKey: 'GOALS-O2.5',
      minOdds: 1.24,
      minPModel: 0.862,
      frameworkQualifiedOnly: false,
      prematchOnly: false,
    },
    dates: ['2026-01-01'],
    summary: {
      slates: 1,
      fixturesChecked: 10,
      o25MarketsChecked: 5,
      qualifying,
      nearMisses: 1,
    },
    rows: Array.from({ length: qualifying }, () => ({ fixtureId: 'f-1' })),
    nearMisses: [],
  };
}

async function withScans<T>(
  files: Record<string, unknown>,
  run: () => Promise<T>
): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-o25-'));
  const previous = process.env.MATCHSLIP_O25_SCAN_DIR;
  process.env.MATCHSLIP_O25_SCAN_DIR = dir;
  try {
    for (const [name, payload] of Object.entries(files)) {
      await fs.writeFile(
        path.join(dir, `${name}.json`),
        JSON.stringify(payload),
        'utf8'
      );
    }
    return await run();
  } finally {
    if (previous === undefined) delete process.env.MATCHSLIP_O25_SCAN_DIR;
    else process.env.MATCHSLIP_O25_SCAN_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('lists saved scans newest first and selects one by label', async () => {
  await withScans(
    {
      'o25-older': scanPayload('2026-01-01T10:00:00.000Z', 1),
      'o25-newer': scanPayload('2026-01-02T10:00:00.000Z', 3),
    },
    async () => {
      const listed = await listO25Scans();
      assert.deepEqual(
        listed.map((entry) => entry.label),
        ['newer', 'older']
      );

      const result = await getO25Scans({ scan: 'older' });
      assert.equal(result.status, 200);
      assert.equal(result.body.selectedLabel, 'older');
      assert.equal(result.body.selected?.rows.length, 1);
    }
  );
});

test('the canonical backfill scan is selected by default', async () => {
  await withScans(
    {
      'o25-2026-01-02': scanPayload('2026-01-02T10:00:00.000Z', 1),
      'o25-backfill': scanPayload('2026-01-01T10:00:00.000Z', 2),
    },
    async () => {
      const listed = await listO25Scans();
      assert.deepEqual(
        listed.map((entry) => entry.label),
        ['2026-01-02', 'backfill']
      );
      assert.equal(
        listed.find((entry) => entry.label === 'backfill')?.isBackfill,
        true
      );

      const result = await getO25Scans();
      assert.equal(result.body.selectedLabel, 'backfill');
      assert.equal(result.body.selected?.rows.length, 2);
    }
  );
});

test('an unsafe scan label falls back to the newest scan', async () => {
  await withScans(
    {
      'o25-2026-01-01': scanPayload('2026-01-01T10:00:00.000Z', 2),
    },
    async () => {
      const result = await getO25Scans({ scan: '../../secrets' });
      assert.equal(result.body.selectedLabel, '2026-01-01');
      assert.equal(result.body.selected?.rows.length, 2);
    }
  );
});

test('missing scan directory returns an empty index', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matchslip-o25-empty-'));
  await fs.rm(dir, { recursive: true, force: true });
  const previous = process.env.MATCHSLIP_O25_SCAN_DIR;
  process.env.MATCHSLIP_O25_SCAN_DIR = dir;
  try {
    const result = await getO25Scans();
    assert.deepEqual(result.body.available, []);
    assert.equal(result.body.selected, null);
  } finally {
    if (previous === undefined) delete process.env.MATCHSLIP_O25_SCAN_DIR;
    else process.env.MATCHSLIP_O25_SCAN_DIR = previous;
  }
});

function scanRow(overrides: Partial<O25ScanRow> = {}): O25ScanRow {
  return {
    dateIso: '2026-01-01',
    fixtureId: '9001',
    match: 'Home FC vs Away FC',
    competition: 'Premier League',
    country: 'England',
    kickoff: '18:00',
    odds: 1.9,
    bookmaker: 'Test Book',
    pModel: 0.61,
    pFair: 0.56,
    edge: 0.05,
    ev: 0.12,
    evStress: 0.09,
    fairOdds: 1.78,
    modelXgHome: 1.4,
    modelXgAway: 1.2,
    confidence: 'High',
    status: 'QUALIFIED',
    reasonCodes: [],
    flags: [],
    oddsAgeSeconds: 120,
    priceQuality: 'prematch',
    matchStatus: 'Scheduled',
    matchResult: null,
    selectionResult: 'Pending',
    ...overrides,
  };
}

function archivedSlate(fixtures: ArchivedSlate['fixtures']): ArchivedSlate {
  return {
    dateIso: '2026-01-01',
    capturedAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    fixtures,
  };
}

test('settling a scan row keeps the captured price and records the score', () => {
  const row = scanRow();
  const fixture = makeFixture({
    id: '9001',
    status: 'Finished',
    statusShort: 'FT',
    score: { home: 2, away: 1, halftimeHome: 1, halftimeAway: 0 },
    markets: [makeMarket('9001-ou-25', 1.9, 'Goals', 'Over 2.5 Goals')],
  });

  const settled = settleO25Row(row, fixture);
  assert.equal(settled.matchStatus, 'Finished');
  assert.equal(settled.matchResult, '2-1');
  assert.equal(settled.selectionResult, 'Win');
  assert.equal(settled.odds, row.odds);
  assert.equal(settled.priceQuality, row.priceQuality);
});

test('settling a scan row is a no-op when nothing changed', () => {
  const row = scanRow({
    matchStatus: 'Finished',
    matchResult: '0-0',
    selectionResult: 'Lost',
  });
  const fixture = makeFixture({
    id: '9001',
    status: 'Finished',
    score: { home: 0, away: 0 },
  });

  assert.equal(settleO25Row(row, fixture), row);
});

test('saved scans are rewritten from the archive and their backtest updated', async () => {
  const row = scanRow();
  await withScans(
    {
      'o25-backfill': {
        generatedAt: '2026-01-02T10:00:00.000Z',
        criteria: {
          selectionKey: 'GOALS-O2.5',
          minOdds: 1.24,
          minPModel: 0.55,
          frameworkQualifiedOnly: false,
          prematchOnly: false,
        },
        dates: ['2026-01-01'],
        summary: {
          slates: 1,
          fixturesChecked: 1,
          o25MarketsChecked: 1,
          qualifying: 1,
          nearMisses: 0,
        },
        rows: [row],
        nearMisses: [],
      },
    },
    async () => {
      const slate = archivedSlate([
        makeFixture({
          id: '9001',
          status: 'Finished',
          statusShort: 'FT',
          score: { home: 2, away: 1 },
        }),
      ]);
      const loadSlate = async (dateIso: string) =>
        dateIso === '2026-01-01' ? slate : null;

      const first = await settleSavedO25Scans(loadSlate);
      assert.deepEqual(first, { files: 1, rows: 1 });

      const dir = process.env.MATCHSLIP_O25_SCAN_DIR as string;
      const written = JSON.parse(
        await fs.readFile(path.join(dir, 'o25-backfill.json'), 'utf8')
      );
      assert.equal(written.rows[0].selectionResult, 'Win');
      assert.equal(written.rows[0].matchResult, '2-1');
      assert.equal(written.rows[0].odds, 1.9);
      assert.equal(written.backtest.wins, 1);
      assert.equal(written.backtest.settled, 1);

      // Re-running over an already settled scan leaves the file untouched.
      const second = await settleSavedO25Scans(loadSlate);
      assert.deepEqual(second, { files: 0, rows: 0 });
    }
  );
});

test('a scan row with no archived fixture is left pending', async () => {
  const row = scanRow();
  await withScans(
    {
      'o25-backfill': {
        generatedAt: '2026-01-02T10:00:00.000Z',
        criteria: {
          selectionKey: 'GOALS-O2.5',
          minOdds: 1.24,
          minPModel: 0.55,
          frameworkQualifiedOnly: false,
          prematchOnly: false,
        },
        dates: ['2026-01-01'],
        summary: {
          slates: 1,
          fixturesChecked: 1,
          o25MarketsChecked: 1,
          qualifying: 1,
          nearMisses: 0,
        },
        rows: [row],
        nearMisses: [],
      },
    },
    async () => {
      const result = await settleSavedO25Scans(async () => null);
      assert.deepEqual(result, { files: 0, rows: 0 });
    }
  );
});

