import { promises as fs } from 'node:fs';
import path from 'node:path';
import { refereeDataDir } from './refereeHistory.ts';
import { writeJsonAtomic } from './atomicWrite.ts';

/**
 * Season card totals per team, cached from API-Football `/teams/statistics`.
 *
 * The archive-derived card model only knows teams that appear in our archived
 * matchdays, so a league we have never archived falls back to one global
 * average. Team statistics give every team a rate without needing a finished
 * archived match, and they are cached per league and season so a rerun is free.
 *
 * The payload's `cards` block is bucketed by fifteen-minute interval, not
 * totalled, so the parser sums the buckets. A team in several competitions gets
 * one row per competition; the model sees their combined rate.
 */

export const TEAM_CARDS_VERSION = 1;

/**
 * Below this, a season record is missing cards rather than describing a very
 * disciplined team: no real side averages under half a card a match, and a
 * partially covered feed does (one league reported 1 yellow in 16 matches).
 */
const MIN_TEAM_CARDS_PER_MATCH = 0.5;

export interface RawApiTeamStatistics {
  team?: { id?: number; name?: string };
  fixtures?: { played?: { total?: number } };
  cards?: {
    yellow?: Record<string, { total?: number | null } | null>;
    red?: Record<string, { total?: number | null } | null>;
  };
}

export interface TeamCardsRecord {
  teamId: number;
  teamName: string;
  leagueId: number;
  season: number;
  matches: number;
  yellow: number;
  red: number;
}

export interface TeamCardsFile {
  version: number;
  updatedAt: string;
  /** Keyed by `${leagueId}:${season}:${teamId}`. */
  teams: Record<string, TeamCardsRecord>;
}

export interface TeamCardRate {
  matches: number;
  cards: number;
}

export function teamCardsKey(
  leagueId: number,
  season: number,
  teamId: number
): string {
  return `${leagueId}:${season}:${teamId}`;
}

function sumBuckets(
  buckets: Record<string, { total?: number | null } | null> | undefined
): number | null {
  let total = 0;
  let seen = false;
  for (const bucket of Object.values(buckets ?? {})) {
    const value = bucket?.total;
    if (typeof value === 'number' && Number.isFinite(value)) {
      total += value;
      seen = true;
    }
  }
  return seen ? total : null;
}

/** One team's season totals, or null when the payload carries no usable count. */
export function parseTeamCardStatistics(
  payload: RawApiTeamStatistics
): { matches: number; yellow: number; red: number } | null {
  const matches = payload.fixtures?.played?.total;
  if (typeof matches !== 'number' || !Number.isFinite(matches) || matches <= 0) {
    return null;
  }
  const yellow = sumBuckets(payload.cards?.yellow);
  const red = sumBuckets(payload.cards?.red);
  // Yellow is the bulk of every card count. A payload with red but no yellow
  // bucket is missing data, not a team that is never booked: treating it as
  // zero would invent a very low rate.
  if (yellow === null) return null;
  const total = yellow + (red ?? 0);
  if (total / matches < MIN_TEAM_CARDS_PER_MATCH) return null;
  return { matches, yellow, red: red ?? 0 };
}

export function emptyTeamCardsFile(nowMs: number = Date.now()): TeamCardsFile {
  return {
    version: TEAM_CARDS_VERSION,
    updatedAt: new Date(nowMs).toISOString(),
    teams: {},
  };
}

function teamCardsPath(): string {
  return path.join(refereeDataDir(), 'team-cards.json');
}

export async function readTeamCardsFile(): Promise<TeamCardsFile | null> {
  try {
    const parsed = JSON.parse(
      await fs.readFile(teamCardsPath(), 'utf8')
    ) as TeamCardsFile;
    if (!parsed || typeof parsed.teams !== 'object' || parsed.teams === null) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeTeamCardsFile(file: TeamCardsFile): Promise<void> {
  await writeJsonAtomic(teamCardsPath(), file);
}

/**
 * One rate per team across every competition it was cached in, keyed by the
 * same `team:<id>` key the card model uses.
 */
export function teamCardRates(
  file: TeamCardsFile | null
): Record<string, TeamCardRate> {
  const rates: Record<string, TeamCardRate> = {};
  if (!file) return rates;
  for (const record of Object.values(file.teams)) {
    if (!record || !Number.isFinite(record.matches) || record.matches <= 0) {
      continue;
    }
    // A cache written before the plausibility floor may still hold such rows.
    if ((record.yellow + record.red) / record.matches < MIN_TEAM_CARDS_PER_MATCH) {
      continue;
    }
    const key = `team:${record.teamId}`;
    const current = rates[key] ?? { matches: 0, cards: 0 };
    current.matches += record.matches;
    current.cards += record.yellow + record.red;
    rates[key] = current;
  }
  return rates;
}
