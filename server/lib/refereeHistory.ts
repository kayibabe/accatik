import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Fixture } from '../../src/types/fixtures.ts';
import type {
  RefereeHistoryDetail,
  RefereeHistorySummary,
  RefereeMatchRecord,
} from '../../src/types/referee.ts';
import type { RawApiEvent } from './apiFootball.ts';
import { writeJsonAtomic } from './atomicWrite.ts';

export type {
  RefereeHistoryDetail,
  RefereeHistorySummary,
  RefereeMatchRecord,
} from '../../src/types/referee.ts';

/**
 * Referee card history, built from our own archive.
 *
 * API-Football has no referee endpoint, so the only honest source is the
 * referee stored on each finished fixture plus the card events of that match.
 * Events are cached per fixture and the referee aggregate is rebuilt from those
 * caches, so a rerun never refetches what it already has and a corrupt
 * aggregate can always be regenerated.
 */

export const REFEREE_HISTORY_VERSION = 1;

export { MIN_REFEREE_SAMPLE } from '../../src/utils/refereeRules.ts';

export interface CachedCardEvents {
  fixtureId: string;
  capturedAt: string;
  yellow: number;
  red: number;
  homeYellow: number;
  homeRed: number;
  awayYellow: number;
  awayRed: number;
  /**
   * The feed returned no events at all for this match. Counts are unknown,
   * never zero: the record is kept so the fixture is not retried, but every
   * average and model must skip it.
   */
  unavailable?: boolean;
}

export interface RefereeHistoryFile {
  version: number;
  updatedAt: string;
  /** Keyed by fixture id, so overlapping archive dates cannot double count. */
  fixtures: Record<string, RefereeMatchRecord>;
}

export interface RefereeIdentityFile {
  version: number;
  updatedAt: string;
  /** fixture id → referee name, for archives captured before the field existed. */
  referees: Record<string, string>;
}

export function refereeDataDir(): string {
  return (
    process.env.MATCHSLIP_REFEREES_DIR ??
    path.join(process.cwd(), 'data', 'referees')
  );
}

function historyPath(): string {
  return path.join(refereeDataDir(), 'history.json');
}

function identitiesPath(): string {
  return path.join(refereeDataDir(), 'fixture-referees.json');
}

function eventsDir(): string {
  return path.join(refereeDataDir(), 'events');
}

/** Stable, accent-insensitive key so name punctuation never splits a record. */
export function normalizeRefereeKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function cardKind(detail: string | undefined): 'yellow' | 'red' | null {
  const value = (detail ?? '').toLowerCase();
  if (value.includes('red')) return 'red';
  if (value.includes('yellow')) return 'yellow';
  return null;
}

function teamSide(
  fixture: Pick<Fixture, 'homeTeam' | 'awayTeam' | 'homeTeamId' | 'awayTeamId'>,
  event: RawApiEvent
): 'home' | 'away' | null {
  const teamId = event.team?.id;
  if (teamId !== undefined && teamId === fixture.homeTeamId) return 'home';
  if (teamId !== undefined && teamId === fixture.awayTeamId) return 'away';

  const name = event.team?.name?.trim().toLowerCase();
  if (!name) return null;
  if (name === fixture.homeTeam.trim().toLowerCase()) return 'home';
  if (name === fixture.awayTeam.trim().toLowerCase()) return 'away';
  return null;
}

/**
 * Counts card events for one fixture. A "second yellow" is one more card shown,
 * so it lands in the yellow bucket exactly as the feed labels it.
 */
export function summarizeCardEvents(
  fixture: Pick<
    Fixture,
    'id' | 'homeTeam' | 'awayTeam' | 'homeTeamId' | 'awayTeamId'
  >,
  events: RawApiEvent[],
  capturedAt: string
): CachedCardEvents {
  const summary: CachedCardEvents = {
    fixtureId: fixture.id,
    capturedAt,
    yellow: 0,
    red: 0,
    homeYellow: 0,
    homeRed: 0,
    awayYellow: 0,
    awayRed: 0,
  };
  // An empty feed is indistinguishable from an uncovered competition. Every
  // match has substitutions, so no events at all means no data, never a
  // card-free match.
  if (events.length === 0) summary.unavailable = true;

  for (const event of events) {
    if ((event.type ?? '').toLowerCase() !== 'card') continue;
    const kind = cardKind(event.detail);
    if (!kind) continue;
    const side = teamSide(fixture, event);

    if (kind === 'yellow') {
      summary.yellow += 1;
      if (side === 'home') summary.homeYellow += 1;
      if (side === 'away') summary.awayYellow += 1;
    } else {
      summary.red += 1;
      if (side === 'home') summary.homeRed += 1;
      if (side === 'away') summary.awayRed += 1;
    }
  }

  return summary;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Averages over one referee's matches. Averages stay null with no sample. */
export function summarizeRefereeMatches(
  records: RefereeMatchRecord[]
): RefereeHistorySummary {
  const matches = records.length;
  if (matches === 0) {
    return { matches, cardsPerMatch: null, yellowPerMatch: null, redPerMatch: null };
  }
  const cards = records.reduce((sum, record) => sum + record.cards, 0);
  const yellow = records.reduce((sum, record) => sum + record.yellow, 0);
  const red = records.reduce((sum, record) => sum + record.red, 0);
  return {
    matches,
    cardsPerMatch: round(cards / matches, 2),
    yellowPerMatch: round(yellow / matches, 2),
    redPerMatch: round(red / matches, 2),
  };
}

/**
 * Projects cached events plus referee identities into the aggregate file.
 * Fixtures without both a referee and cached events are skipped, never
 * counted as a zero-card match.
 */
export function rebuildRefereeHistory(
  fixtures: Fixture[],
  identities: Record<string, string>,
  events: Record<string, CachedCardEvents>,
  nowMs: number = Date.now()
): RefereeHistoryFile {
  const records: Record<string, RefereeMatchRecord> = {};

  for (const fixture of fixtures) {
    const referee = fixture.referee?.trim() || identities[fixture.id];
    const cached = events[fixture.id];
    if (!referee || !cached || cached.unavailable) continue;

    const home = fixture.score?.home;
    const away = fixture.score?.away;
    records[fixture.id] = {
      fixtureId: fixture.id,
      dateIso: fixture.matchDateIso,
      referee,
      competition: fixture.competition,
      homeTeam: fixture.homeTeam,
      awayTeam: fixture.awayTeam,
      score:
        home !== null && home !== undefined && away !== null && away !== undefined
          ? `${home}-${away}`
          : null,
      yellow: cached.yellow,
      red: cached.red,
      cards: cached.yellow + cached.red,
    };
  }

  return {
    version: REFEREE_HISTORY_VERSION,
    updatedAt: new Date(nowMs).toISOString(),
    fixtures: records,
  };
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function readRefereeHistoryFile(): Promise<RefereeHistoryFile | null> {
  const parsed = await readJson<RefereeHistoryFile>(historyPath());
  if (!parsed || typeof parsed.fixtures !== 'object' || parsed.fixtures === null) {
    return null;
  }
  return parsed;
}

export async function writeRefereeHistoryFile(
  file: RefereeHistoryFile
): Promise<void> {
  await writeJsonAtomic(historyPath(), file);
}

export async function readRefereeIdentities(): Promise<Record<string, string>> {
  const parsed = await readJson<RefereeIdentityFile>(identitiesPath());
  return parsed && typeof parsed.referees === 'object' && parsed.referees !== null
    ? parsed.referees
    : {};
}

export interface RefereeCheckFile {
  version: number;
  updatedAt: string;
  /** fixture id → ISO time the feed was last asked for its referee. */
  checkedAt: Record<string, string>;
}

function checksPath(): string {
  return path.join(refereeDataDir(), 'referee-checks.json');
}

/**
 * When each fixture's referee was last looked up. Without this, a bounded run
 * always re-spends its budget on the same front of the queue and never advances.
 */
export async function readRefereeCheckTimes(): Promise<Record<string, string>> {
  const parsed = await readJson<RefereeCheckFile>(checksPath());
  return parsed && typeof parsed.checkedAt === 'object' && parsed.checkedAt !== null
    ? parsed.checkedAt
    : {};
}

export async function writeRefereeCheckTimes(
  checkedAt: Record<string, string>,
  nowMs: number = Date.now()
): Promise<void> {
  const file: RefereeCheckFile = {
    version: REFEREE_HISTORY_VERSION,
    updatedAt: new Date(nowMs).toISOString(),
    checkedAt,
  };
  await writeJsonAtomic(checksPath(), file);
}

export async function writeRefereeIdentities(
  referees: Record<string, string>,
  nowMs: number = Date.now()
): Promise<void> {
  const file: RefereeIdentityFile = {
    version: REFEREE_HISTORY_VERSION,
    updatedAt: new Date(nowMs).toISOString(),
    referees,
  };
  await writeJsonAtomic(identitiesPath(), file);
}

/**
 * Fills a fixture's missing referee from the identity cache. The archive is
 * never rewritten: the cache is the durable home for names captured later.
 */
export function attachKnownReferees(
  fixtures: Fixture[],
  identities: Record<string, string>
): Fixture[] {
  return fixtures.map((fixture) => {
    if (fixture.referee?.trim()) return fixture;
    const known = identities[fixture.id];
    return known ? { ...fixture, referee: known } : fixture;
  });
}

export async function readCachedCardEvents(): Promise<
  Record<string, CachedCardEvents>
> {
  const directory = eventsDir();
  let names: string[];
  try {
    names = await fs.readdir(directory);
  } catch {
    return {};
  }

  const entries: Record<string, CachedCardEvents> = {};
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const parsed = await readJson<CachedCardEvents>(path.join(directory, name));
    if (!parsed || typeof parsed.fixtureId !== 'string') continue;
    entries[parsed.fixtureId] = parsed;
  }
  return entries;
}

export async function writeCachedCardEvents(
  entry: CachedCardEvents
): Promise<void> {
  const safe = entry.fixtureId.replace(/[^0-9A-Za-z_-]/g, '');
  if (!safe) throw new Error('invalid fixture id for card events');
  await writeJsonAtomic(path.join(eventsDir(), `${safe}.json`), entry);
}

/**
 * Card summaries for the requested referee names, read once per request.
 * Names with no recorded matches get a zero-match summary rather than being
 * omitted, so the caller can distinguish "unknown" from "no sample".
 */
export async function readRefereeSummaries(
  names: string[]
): Promise<Map<string, RefereeHistorySummary>> {
  const summaries = new Map<string, RefereeHistorySummary>();
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  if (unique.length === 0) return summaries;

  const requested = new Map(
    unique.map((name) => [normalizeRefereeKey(name), name])
  );
  const grouped = new Map<string, RefereeMatchRecord[]>();

  const file = await readRefereeHistoryFile();
  for (const record of Object.values(file?.fixtures ?? {})) {
    const key = normalizeRefereeKey(record.referee);
    if (!requested.has(key)) continue;
    const list = grouped.get(key) ?? [];
    list.push(record);
    grouped.set(key, list);
  }

  for (const [key, name] of requested) {
    summaries.set(name, summarizeRefereeMatches(grouped.get(key) ?? []));
  }
  return summaries;
}

/**
 * One referee's full record for the drill-down panel: the same averages as
 * the package, plus every archived match behind them, newest first.
 */
export async function readRefereeDetail(
  name: string
): Promise<RefereeHistoryDetail> {
  const trimmed = name.trim();
  const key = normalizeRefereeKey(trimmed);
  const file = trimmed ? await readRefereeHistoryFile() : null;
  const fixtures = Object.values(file?.fixtures ?? {})
    .filter((record) => normalizeRefereeKey(record.referee) === key)
    .sort(
      (a, b) =>
        b.dateIso.localeCompare(a.dateIso) ||
        b.fixtureId.localeCompare(a.fixtureId)
    );

  return {
    // The archive's spelling wins; the caller may have typed a variant.
    name: fixtures[0]?.referee ?? trimmed,
    ...summarizeRefereeMatches(fixtures),
    fixtures,
  };
}
