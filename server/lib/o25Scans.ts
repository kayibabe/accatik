import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Fixture } from '../../src/types/fixtures.ts';
import type {
  O25ScanIndexEntry,
  O25ScanPayload,
  O25ScanRow,
} from '../../src/types/o25.ts';
import { evaluateMarketSettlement } from '../../src/utils/accaMath.ts';
import { summariseO25Backtest } from '../../src/utils/o25Backtest.ts';
import { writeJsonAtomic } from './atomicWrite.ts';
import { readArchivedSlate, type ArchivedSlate } from './slateArchive.ts';

/**
 * Read-only access to the Over 2.5 scanner's saved JSON output.
 *
 * The scanner is a standalone script; the workbench only consumes its files.
 * No upstream data is fetched here, so a missing/old scan is reported honestly
 * instead of being silently regenerated from live prices.
 */

const FILE_PREFIX = 'o25-';
/** Canonical cache produced by `npm run o25:backfill`. */
const BACKFILL_LABEL = 'backfill';

function scanDir(): string {
  return (
    process.env.MATCHSLIP_O25_SCAN_DIR ??
    path.join(process.cwd(), 'data', 'o25-scans')
  );
}

function safeLabel(label: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(label);
}

function fileFor(label: string): string {
  return path.join(scanDir(), `${FILE_PREFIX}${label}.json`);
}

function isScanPayload(value: unknown): value is O25ScanPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<O25ScanPayload>;
  return (
    typeof candidate.generatedAt === 'string' &&
    Array.isArray(candidate.dates) &&
    Array.isArray(candidate.rows) &&
    Array.isArray(candidate.nearMisses) &&
    Boolean(candidate.criteria) &&
    Boolean(candidate.summary)
  );
}

async function readScan(label: string): Promise<O25ScanPayload | null> {
  if (!safeLabel(label)) return null;
  try {
    const raw = await fs.readFile(fileFor(label), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return isScanPayload(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Newest scan first, using the generation stamp rather than the filename. */
export async function listO25Scans(): Promise<O25ScanIndexEntry[]> {
  let names: string[];
  try {
    names = await fs.readdir(scanDir());
  } catch {
    return [];
  }

  const labels = names
    .filter((name) => name.startsWith(FILE_PREFIX) && name.endsWith('.json'))
    .map((name) => name.slice(FILE_PREFIX.length, -'.json'.length))
    .filter(safeLabel);

  const entries = await Promise.all(
    labels.map(async (label) => {
      const payload = await readScan(label);
      if (!payload) return null;
      const dates = [...payload.dates].sort();
      const entry: O25ScanIndexEntry = {
        label,
        dateFrom: dates[0] ?? null,
        dateTo: dates[dates.length - 1] ?? null,
        generatedAt: payload.generatedAt,
        qualifying: payload.rows.length,
        minOdds: payload.criteria.minOdds,
        minPModel: payload.criteria.minPModel,
        isBackfill: label === BACKFILL_LABEL,
      };
      return entry;
    })
  );

  return entries
    .filter((entry): entry is O25ScanIndexEntry => entry !== null)
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
}

export interface O25ScansResponse {
  available: O25ScanIndexEntry[];
  selectedLabel: string | null;
  selected: O25ScanPayload | null;
}

export async function getO25Scans(request: {
  scan?: string;
} = {}): Promise<{ status: number; body: O25ScansResponse }> {
  const available = await listO25Scans();
  const requested =
    request.scan && safeLabel(request.scan)
      ? request.scan
      : available.some((entry) => entry.isBackfill)
        ? BACKFILL_LABEL
        : (available[0]?.label ?? null);
  const selected = requested ? await readScan(requested) : null;

  return {
    status: 200,
    body: {
      available,
      selectedLabel: selected ? requested : null,
      selected,
    },
  };
}

const O25_MARKET = {
  id: 'o25',
  label: 'Over 2.5 Goals',
  marketType: 'Goals' as const,
};

/** Rebuilds one scan row from the archived fixture without touching its price. */
export function settleO25Row(row: O25ScanRow, fixture: Fixture): O25ScanRow {
  const home = fixture.score?.home;
  const away = fixture.score?.away;
  const matchResult =
    typeof home === 'number' && typeof away === 'number'
      ? `${home}-${away}`
      : null;
  const selectionResult = evaluateMarketSettlement(fixture, O25_MARKET);

  if (
    row.matchStatus === fixture.status &&
    row.matchResult === matchResult &&
    row.selectionResult === selectionResult
  ) {
    return row;
  }

  return {
    ...row,
    matchStatus: fixture.status,
    matchResult,
    selectionResult,
  };
}

/**
 * Refreshes every saved scan row from the durable slate archive. Called by the
 * results-refresh script and the server's automatic settlement sweep so the
 * qualifiers page does not keep showing "Pending" after a match has finished.
 */
export async function settleSavedO25Scans(
  loadSlate: (dateIso: string) => Promise<ArchivedSlate | null> = readArchivedSlate
): Promise<{ files: number; rows: number }> {
  let names: string[];
  try {
    names = (await fs.readdir(scanDir())).filter((name) =>
      /^o25-.+\.json$/.test(name)
    );
  } catch {
    return { files: 0, rows: 0 };
  }

  const slates = new Map<string, ArchivedSlate | null>();
  const readSlate = async (dateIso: string): Promise<ArchivedSlate | null> => {
    if (!slates.has(dateIso)) slates.set(dateIso, await loadSlate(dateIso));
    return slates.get(dateIso) ?? null;
  };

  let filesChanged = 0;
  let rowsChanged = 0;

  for (const name of names) {
    const file = path.join(scanDir(), name);
    let payload: O25ScanPayload;
    try {
      payload = JSON.parse(await fs.readFile(file, 'utf8')) as O25ScanPayload;
    } catch {
      continue;
    }
    if (!Array.isArray(payload.rows) || !Array.isArray(payload.nearMisses)) {
      continue;
    }

    let changed = false;
    const settleRow = async (row: O25ScanRow): Promise<O25ScanRow> => {
      const slate = await readSlate(row.dateIso);
      const fixture = slate?.fixtures.find((item) => item.id === row.fixtureId);
      if (!fixture) return row;

      const settled = settleO25Row(row, fixture);
      if (settled !== row) {
        changed = true;
        rowsChanged += 1;
      }
      return settled;
    };

    const rows = await Promise.all(payload.rows.map(settleRow));
    const nearMisses = await Promise.all(payload.nearMisses.map(settleRow));
    if (!changed) continue;

    await writeJsonAtomic(file, {
      ...payload,
      rows,
      nearMisses,
      backtest: summariseO25Backtest(rows),
    });
    filesChanged += 1;
  }

  return { files: filesChanged, rows: rowsChanged };
}
