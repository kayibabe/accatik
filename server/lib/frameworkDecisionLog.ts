import { promises as fs } from 'node:fs';
import path from 'node:path';
import { updateJsonAtomic } from './atomicWrite.ts';
import type {
  Fixture,
  MarketType,
  SettlementStatus,
} from '../../src/types/fixtures.ts';
import {
  evaluateMarketSettlement,
  isDecidedSettlement,
  marketSettlementMetrics,
} from '../../src/utils/accaMath.ts';
import type {
  ConfidenceClass,
  FixtureModelSummary,
  FrameworkStatus,
  ReasonCode,
  SuitabilityFlag,
} from '../../src/framework/index.ts';
import type { TeamGoalsContext } from '../../src/framework/marketRules.ts';

/**
 * Durable, immutable decision records (§15.3, R-18).
 *
 * Slate archives deliberately strip derived framework output so a stored slate
 * stays reproducible from its frozen prices. The decision log is the separate,
 * append-only home for what the framework actually decided: every accepted,
 * held and rejected market with its price snapshot, model version and reasons.
 * Records are upserted by decision id, so a later request can refine a decision
 * (for example after slate caps) without rewriting the price it was based on.
 */

export const DECISION_SCHEMA_VERSION = '1.0';

export interface FrameworkOddsSnapshot {
  odds: number;
  bookmaker: string | null;
  capturedAt: string | null;
  matchDateIso: string;
  fixtureStatus: string;
}

/**
 * What actually happened to a decision once its match was played.
 *
 * Only decided settlements are stored. `settledAt` is the first time the
 * outcome was observed and is kept across refreshes, so the record answers
 * both "what happened" and "when did we know".
 */
export interface FrameworkDecisionOutcome {
  settlement: Exclude<SettlementStatus, 'Pending' | 'Live'>;
  marketType: MarketType;
  score: { home: number; away: number } | null;
  fixtureStatus: string;
  settledAt: string;
}

export interface FrameworkDecisionRecord {
  decisionId: string;
  schemaVersion: string;
  frameworkVersion: string;
  modelVersion: string;
  decidedAt: string;
  matchDateIso: string;
  fixtureId: string;
  homeTeam: string;
  awayTeam: string;
  competition: string;
  country: string;
  marketId: string;
  selectionKey: string;
  status: FrameworkStatus;
  reasonCodes: ReasonCode[];
  confidence: ConfidenceClass;
  confidenceDowngrades: string[];
  flags: SuitabilityFlag[];
  pModel: number | null;
  /** Calibrated model and fit provenance, when a validated fit was supplied. */
  pModelCalibrated?: number | null;
  calibrationAlgorithm?: string | null;
  calibrationTrainingCutoff?: string | null;
  calibrationTrainingRows?: number | null;
  pFair: number | null;
  /** Blend probability the value gates ran on; null on pre-blend records. */
  pUsed?: number | null;
  edge: number | null;
  relativeEdge: number | null;
  ev: number | null;
  pStress: number | null;
  evStress: number | null;
  fairOdds: number | null;
  odds: number;
  benchmarkBook: string | null;
  executionBook: string | null;
  oddsAgeSeconds: number | null;
  marketComplete: boolean;
  model: FixtureModelSummary | null;
  marketContext: TeamGoalsContext | null;
  oddsSnapshot: FrameworkOddsSnapshot;
  staked: boolean;
  capReasonCodes: ReasonCode[];
  /**
   * Final result for this decision, written by the settlement sweep. Absent
   * until the match is played; a rewrite of the decision never erases it.
   */
  outcome?: FrameworkDecisionOutcome | null;
}

export interface FrameworkDecisionFile {
  dateIso: string;
  createdAt: string;
  updatedAt: string;
  decisions: FrameworkDecisionRecord[];
}

/** Pure projection: one record per assessed market on a fixture. */
export function buildDecisionRecords(
  fixtures: Fixture[],
  nowMs: number
): FrameworkDecisionRecord[] {
  const decidedAt = new Date(nowMs).toISOString();
  const records: FrameworkDecisionRecord[] = [];

  for (const fixture of fixtures) {
    // A price captured after kickoff is not a pre-match decision input. The
    // Nov-14 bulk re-capture (+70h) showed how a post-kickoff quote can slip
    // into the log as a valid-looking snapshot; never record it.
    const pricedAfterKickoff =
      fixture.kickoffTimestamp !== undefined &&
      fixture.pricedAt !== undefined &&
      Date.parse(fixture.pricedAt) > fixture.kickoffTimestamp;
    if (pricedAfterKickoff) continue;
    for (const market of fixture.markets) {
      const decision = market.framework;
      if (!decision) continue;
      records.push({
        decisionId: `${fixture.matchDateIso}:${fixture.id}:${market.id}`,
        schemaVersion: DECISION_SCHEMA_VERSION,
        frameworkVersion: fixture.framework?.version ?? '',
        modelVersion: fixture.framework?.modelVersion ?? '',
        decidedAt,
        matchDateIso: fixture.matchDateIso,
        fixtureId: fixture.id,
        homeTeam: fixture.homeTeam,
        awayTeam: fixture.awayTeam,
        competition: fixture.competition,
        country: fixture.country,
        marketId: market.id,
        selectionKey: decision.selectionKey,
        status: decision.status,
        reasonCodes: [...decision.reasonCodes],
        confidence: decision.confidence,
        confidenceDowngrades: [...decision.confidenceDowngrades],
        flags: [...decision.flags],
        pModel: decision.pModel,
        pModelCalibrated: decision.pModelCalibrated ?? null,
        calibrationAlgorithm: decision.calibrator?.algorithm ?? null,
        calibrationTrainingCutoff: decision.calibrator?.trainingCutoff ?? null,
        calibrationTrainingRows: decision.calibrator?.trainingRows ?? null,
        pFair: decision.pFair,
        pUsed: decision.pUsed ?? null,
        edge: decision.edge,
        relativeEdge: decision.relativeEdge,
        ev: decision.ev,
        pStress: decision.pStress,
        evStress: decision.evStress,
        fairOdds: decision.fairOdds,
        odds: market.odds,
        benchmarkBook: decision.benchmarkBook,
        executionBook: decision.executionBook,
        oddsAgeSeconds: decision.oddsAgeSeconds,
        marketComplete: decision.marketComplete,
        model: fixture.framework?.model ?? null,
        marketContext: decision.marketContext,
        oddsSnapshot: {
          odds: market.odds,
          bookmaker: market.bookmaker ?? null,
          capturedAt: fixture.pricedAt ?? null,
          matchDateIso: fixture.matchDateIso,
          fixtureStatus: fixture.status,
        },
        staked: decision.staked ?? false,
        capReasonCodes: (decision.capReasonCodes ?? []).slice(),
      });
    }
  }
  return records;
}

export function decisionLogDir(): string {
  return (
    process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR ??
    path.join(process.cwd(), 'data', 'framework-decisions')
  );
}

function fileFor(dateIso: string): string {
  return path.join(decisionLogDir(), `${dateIso}.json`);
}

const cache = new Map<string, { loadedAt: number; file: FrameworkDecisionFile }>();
const CACHE_TTL_MS = 10 * 60 * 1000;

export function clearDecisionLogCache(): void {
  cache.clear();
}

export async function readDecisionFile(
  dateIso: string,
  nowMs: number = Date.now(),
  readText: (file: string) => Promise<string> = async (file) =>
    fs.readFile(file, 'utf8')
): Promise<FrameworkDecisionFile | null> {
  const cached = cache.get(dateIso);
  if (cached && nowMs - cached.loadedAt < CACHE_TTL_MS) return cached.file;
  try {
    const raw = await readText(fileFor(dateIso));
    const parsed = JSON.parse(raw) as FrameworkDecisionFile;
    if (!parsed || !Array.isArray(parsed.decisions)) return null;
    const file = {
      dateIso,
      createdAt: parsed.createdAt,
      updatedAt: parsed.updatedAt,
      decisions: parsed.decisions,
    };
    // Do not let a slow disk read overwrite a cache entry published by a
    // completed write while the read was in flight.
    const concurrent = cache.get(dateIso);
    if (concurrent && nowMs - concurrent.loadedAt < CACHE_TTL_MS) {
      return concurrent.file;
    }
    cache.set(dateIso, { loadedAt: nowMs, file });
    return file;
  } catch {
    return null;
  }
}

/** Upserts by decision id and writes atomically. */
export async function writeDecisionRecords(
  dateIso: string,
  records: FrameworkDecisionRecord[],
  nowMs: number = Date.now()
): Promise<void> {
  if (records.length === 0) return;
  const timestamp = new Date(nowMs).toISOString();
  const file = await updateJsonAtomic<FrameworkDecisionFile>(
    fileFor(dateIso),
    { dateIso, createdAt: timestamp, updatedAt: timestamp, decisions: [] },
    (previous) => {
      const byId = new Map(
        (Array.isArray(previous.decisions) ? previous.decisions : []).map((record) => [
          record.decisionId,
          record,
        ])
      );
      for (const record of records) {
        // A re-assessment replaces the decision but must not erase the result
        // the settlement sweep already observed for it.
        const prior = byId.get(record.decisionId);
        byId.set(
          record.decisionId,
          prior?.outcome && !record.outcome
            ? { ...record, outcome: prior.outcome }
            : record
        );
      }

      return {
        dateIso,
        createdAt: previous.createdAt ?? timestamp,
        updatedAt: timestamp,
        decisions: [...byId.values()].sort((a, b) =>
          a.decisionId.localeCompare(b.decisionId)
        ),
      };
    }
  );
  cache.set(dateIso, { loadedAt: nowMs, file });
}

/** Decisions the desk actually put forward, not every assessed market. */
export function isSystemPickRecord(record: FrameworkDecisionRecord): boolean {
  return (
    record.staked ||
    record.status === 'QUALIFIED' ||
    record.status === 'CONDITIONAL_REVIEW'
  );
}

export interface DecisionOutcomeSettlement {
  /** Decision files that gained at least one outcome. */
  files: number;
  /** Decision records whose outcome was written or refreshed. */
  records: number;
}

/**
 * Writes the final Won/Lost/Void result of every system pick onto its durable
 * decision record.
 *
 * The archive is the source of truth for the score; the decision log is the
 * record of what was picked. Joining them once, at settlement time, means
 * analytics can read outcomes without re-grading the whole archive, and a
 * matchday keeps its scorecard after its prices leave the live slate. A later
 * re-assessment of the decision preserves the outcome (see
 * `writeDecisionRecords`), while a corrected score refreshes it here.
 */
export async function settleDecisionOutcomes(
  dateFixtures: Iterable<readonly [string, Fixture[]]>,
  nowMs: number = Date.now()
): Promise<DecisionOutcomeSettlement> {
  const summary: DecisionOutcomeSettlement = { files: 0, records: 0 };

  for (const [dateIso, fixtures] of dateFixtures) {
    const file = await readDecisionFile(dateIso, nowMs);
    if (!file) continue;
    const fixtureById = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
    const updated: FrameworkDecisionRecord[] = [];

    for (const record of file.decisions) {
      if (!isSystemPickRecord(record)) continue;
      const fixture = fixtureById.get(record.fixtureId);
      if (!fixture) continue;
      const market =
        (fixture.allMarkets ?? fixture.markets).find(
          (option) => option.id === record.marketId
        ) ?? fixture.markets.find((option) => option.id === record.marketId);
      if (!market) continue;

      const settlement = evaluateMarketSettlement(fixture, market);
      if (!isDecidedSettlement(settlement)) continue;

      const home = fixture.score?.home;
      const away = fixture.score?.away;
      const score =
        typeof home === 'number' && typeof away === 'number'
          ? { home, away }
          : null;
      const previous = record.outcome;
      if (
        previous &&
        previous.settlement === settlement &&
        previous.marketType === market.marketType &&
        previous.fixtureStatus === fixture.status &&
        previous.score?.home === score?.home &&
        previous.score?.away === score?.away
      ) {
        continue;
      }

      updated.push({
        ...record,
        outcome: {
          settlement,
          marketType: market.marketType,
          score,
          fixtureStatus: fixture.status,
          // Keep when the settlement itself did not change, so the timestamp
          // means "first observed", not "last swept".
          settledAt:
            previous?.settlement === settlement && previous.settledAt
              ? previous.settledAt
              : new Date(nowMs).toISOString(),
        },
      });
    }

    if (updated.length === 0) continue;
    await writeDecisionRecords(dateIso, updated, nowMs);
    summary.files += 1;
    summary.records += updated.length;
  }

  return summary;
}

export interface DecisionOutcomeRecord {
  marketType: MarketType;
  settled: number;
  wins: number;
  losses: number;
  voids: number;
  hitRate: number | null;
  stake: number;
  returns: number;
  netPnl: number;
  roi: number | null;
}

export interface DecisionOutcomeSummary {
  generatedAt: string;
  firstDateIso: string | null;
  lastDateIso: string | null;
  sampleDates: number;
  rows: DecisionOutcomeRecord[];
}

async function listDecisionDates(): Promise<string[]> {
  try {
    const names = await fs.readdir(decisionLogDir());
    return names
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .map((name) => name.slice(0, 10))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Flat-stake record of every persisted system-pick outcome, by market family.
 * Voids return their stake and stay out of the hit rate and ROI.
 */
export async function summariseDecisionOutcomes(
  nowMs: number = Date.now()
): Promise<DecisionOutcomeSummary> {
  const dates = await listDecisionDates();
  const tallies = new Map<string, DecisionOutcomeRecord>();
  const seen = new Set<string>();
  let firstDateIso: string | null = null;
  let lastDateIso: string | null = null;
  let sampleDates = 0;

  for (const dateIso of dates) {
    const file = await readDecisionFile(dateIso, nowMs);
    if (!file) continue;
    let used = false;
    for (const record of file.decisions) {
      const outcome = record.outcome;
      if (!outcome) continue;
      const key = `${record.fixtureId}:${record.marketId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      used = true;

      const row = tallies.get(outcome.marketType) ?? {
        marketType: outcome.marketType,
        settled: 0,
        wins: 0,
        losses: 0,
        voids: 0,
        hitRate: null,
        stake: 0,
        returns: 0,
        netPnl: 0,
        roi: null,
      };
      row.settled += 1;
      if (outcome.settlement === 'Win' || outcome.settlement === 'Half Win') {
        row.wins += 1;
      } else if (
        outcome.settlement === 'Lost' ||
        outcome.settlement === 'Half Loss'
      ) {
        row.losses += 1;
      } else {
        row.voids += 1;
      }
      // Quarter-line halves risk half a stake; voids return it untouched.
      const metrics = marketSettlementMetrics(outcome.settlement, record.odds);
      row.stake += metrics.stake;
      row.returns += metrics.returns;
      tallies.set(outcome.marketType, row);
    }
    if (used) {
      sampleDates += 1;
      firstDateIso ??= dateIso;
      lastDateIso = dateIso;
    }
  }

  const rows = [...tallies.values()]
    .map((row) => {
      const decided = row.wins + row.losses;
      const netPnl = row.returns - row.stake;
      return {
        ...row,
        hitRate:
          decided > 0 ? Math.round((row.wins / decided) * 1000) / 10 : null,
        netPnl: Math.round(netPnl * 100) / 100,
        roi: row.stake > 0 ? Math.round((netPnl / row.stake) * 1000) / 10 : null,
      };
    })
    .sort((a, b) => a.marketType.localeCompare(b.marketType));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    firstDateIso,
    lastDateIso,
    sampleDates,
    rows,
  };
}

/** ISO week key (Monday-based) used to scope weekly exposure. */
export function isoWeekKey(dateIso: string): string {
  const parsed = Date.parse(`${dateIso}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return '';
  const date = new Date(parsed);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7
  );
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function dateIsoDaysBefore(dateIso: string, days: number): string | null {
  const parsed = Date.parse(`${dateIso}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Units already staked earlier in the same ISO week. The current matchday is
 * excluded, so a repeated request cannot inflate its own exposure.
 */
export async function priorWeeklyStakeUnits(
  matchDateIso: string,
  nowMs: number = Date.now()
): Promise<{ units: number; weekKey: string }> {
  const weekKey = isoWeekKey(matchDateIso);
  if (!weekKey) return { units: 0, weekKey: '' };
  let units = 0;
  for (let days = 1; days <= 7; days += 1) {
    const dateIso = dateIsoDaysBefore(matchDateIso, days);
    if (!dateIso || isoWeekKey(dateIso) !== weekKey) continue;
    const file = await readDecisionFile(dateIso, nowMs);
    if (!file) continue;
    units += file.decisions.filter(
      (record) => record.staked && isoWeekKey(record.matchDateIso) === weekKey
    ).length;
  }
  return { units, weekKey };
}
