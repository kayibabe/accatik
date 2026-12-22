import type {
  Fixture,
  FixtureFrameworkSummary,
  MarketOption,
} from '../../src/types/fixtures.ts';
import type { MarketFrameworkAssessment } from '../../src/framework/assessment.ts';
import type {
  ConfidenceClass,
  FrameworkStatus,
  ReasonCode,
  SuitabilityFlag,
} from '../../src/framework/config.ts';
import {
  CONFIDENCE_RANK,
  DEFAULT_FRAMEWORK_CONFIG,
  FRAMEWORK_VERSION,
  STATUS_RANK,
} from '../../src/framework/config.ts';
import type { ValueAssessment } from '../../src/framework/value.ts';
import {
  readDecisionFile,
  type FrameworkDecisionRecord,
} from './frameworkDecisionLog.ts';

/**
 * Replays durable framework decisions onto archived fixtures.
 *
 * Slate archives deliberately drop derived framework output so the stored
 * prices stay reproducible. The decision log keeps the same decision with its
 * model probability, edge, EV and stressed EV, so a finished card can still
 * explain why the pick was taken (or refused) instead of silently losing the
 * model column after the match kicks off.
 */

const HARD_FAIL_CODES = new Set<ReasonCode>([
  'ODDS_BELOW_MIN',
  'EDGE_BELOW_MIN',
  'NON_POSITIVE_EV',
  'STRESS_EV_NON_POSITIVE',
]);

function valueFromDecision(
  record: FrameworkDecisionRecord
): ValueAssessment | null {
  if (record.pModel === null || record.pFair === null) return null;
  const edge = record.edge ?? record.pModel - record.pFair;
  const pUsed = record.pUsed ?? record.pModel;
  const pStress =
    record.pStress ??
    record.pModel -
      DEFAULT_FRAMEWORK_CONFIG.stressShrinkage * (record.pModel - record.pFair);
  const ev =
    record.ev ?? record.pModel * record.odds - 1;
  return {
    pModel: record.pModel,
    pModelCalibrated: record.pModelCalibrated ?? null,
    pFair: record.pFair,
    pUsed,
    edge,
    edgeUsed: pUsed - record.pFair,
    relativeEdge:
      record.relativeEdge ?? (record.pFair > 0 ? edge / record.pFair : 0),
    ev,
    pStress,
    evStress: record.evStress ?? pStress * record.odds - 1,
    // Matches src/framework/value.ts: fairOdds is the model break-even price
    // (1 ÷ pModel). An older fallback used 1 ÷ pFair here, which made the same
    // field mean two different things depending on the code path.
    fairOdds: record.fairOdds ?? (record.pModel > 0 ? 1 / record.pModel : 0),
    hardFail: record.reasonCodes.filter((code) => HARD_FAIL_CODES.has(code)),
    outlier: edge > DEFAULT_FRAMEWORK_CONFIG.outlierEdge,
  };
}

/** One decision record back into the market assessment the UI already reads. */
export function assessmentFromDecision(
  record: FrameworkDecisionRecord
): MarketFrameworkAssessment {
  return {
    marketId: record.marketId,
    selectionKey: record.selectionKey,
    status: record.status,
    reasonCodes: [...record.reasonCodes],
    pModel: record.pModel,
    pModelCalibrated: record.pModelCalibrated ?? null,
    calibrator: record.calibrationAlgorithm
      ? {
          algorithm: 'platt-logit-v1',
          trainingCutoff: record.calibrationTrainingCutoff ?? '',
          trainingRows: record.calibrationTrainingRows ?? 0,
        }
      : null,
    pFair: record.pFair,
    pUsed: record.pUsed ?? record.pModel,
    edge: record.edge,
    relativeEdge: record.relativeEdge,
    ev: record.ev,
    evStress: record.evStress,
    pStress: record.pStress,
    fairOdds: record.fairOdds,
    confidence: record.confidence,
    confidenceDowngrades: [...record.confidenceDowngrades],
    flags: [...record.flags],
    marketContext: record.marketContext,
    oddsAgeSeconds: record.oddsAgeSeconds,
    marketComplete: record.marketComplete,
    benchmarkBook: record.benchmarkBook,
    executionBook: record.executionBook,
    value: valueFromDecision(record),
    staked: record.staked,
    capReasonCodes: [...record.capReasonCodes],
    calibration: null,
    calibrationUnavailable: true,
  };
}

function bestConfidence(records: FrameworkDecisionRecord[]): ConfidenceClass {
  return records.reduce<ConfidenceClass>(
    (best, record) =>
      CONFIDENCE_RANK[record.confidence] > CONFIDENCE_RANK[best]
        ? record.confidence
        : best,
    'Insufficient evidence'
  );
}

function statusFor(records: FrameworkDecisionRecord[]): FrameworkStatus {
  return records.reduce<FrameworkStatus>(
    (best, record) =>
      STATUS_RANK[record.status] > STATUS_RANK[best] ? record.status : best,
    'INSUFFICIENT_DATA'
  );
}

function summaryFromDecisions(
  records: FrameworkDecisionRecord[]
): FixtureFrameworkSummary {
  const counts = {
    qualified: 0,
    review: 0,
    screenOnly: 0,
    rejected: 0,
    insufficient: 0,
  };
  for (const record of records) {
    switch (record.status) {
      case 'QUALIFIED':
        counts.qualified += 1;
        break;
      case 'CONDITIONAL_REVIEW':
        counts.review += 1;
        break;
      case 'SCREEN_ONLY':
        counts.screenOnly += 1;
        break;
      case 'REJECTED':
        counts.rejected += 1;
        break;
      default:
        counts.insufficient += 1;
    }
  }

  const model = records.find((record) => record.model)?.model ?? null;
  const first = records[0];
  return {
    version: first?.frameworkVersion || FRAMEWORK_VERSION,
    modelVersion: first?.modelVersion || DEFAULT_FRAMEWORK_CONFIG.modelVersion,
    status: statusFor(records),
    confidence: bestConfidence(records),
    dataOk: records.some((record) => record.pModel !== null),
    flags: [...new Set(records.flatMap((record) => record.flags))] as SuitabilityFlag[],
    reasonCodes: [...new Set(records.flatMap((record) => record.reasonCodes))] as ReasonCode[],
    model,
    summary: `Replayed from the decision log: ${counts.qualified} qualified, ${
      counts.rejected
    } rejected and ${counts.insufficient} unresolved of ${
      records.length
    } assessed markets.`,
    counts,
  };
}

/**
 * Joins the decision log to a slate. Scheduled fixtures keep their live
 * assessment; a completed or archived fixture gets the durable record instead.
 * Detail surfaces have no live assessment, so they set `includeScheduled`.
 */
export interface HydrateOptions {
  includeScheduled?: boolean;
}

export async function hydrateFromDecisionLog(
  fixtures: Fixture[],
  dateIso: string,
  nowMs: number = Date.now(),
  options: HydrateOptions = {}
): Promise<Fixture[]> {
  if (fixtures.length === 0) return fixtures;
  const file = await readDecisionFile(dateIso, nowMs);
  if (!file || file.decisions.length === 0) return fixtures;

  const byFixture = new Map<string, FrameworkDecisionRecord[]>();
  for (const record of file.decisions) {
    const list = byFixture.get(record.fixtureId) ?? [];
    list.push(record);
    byFixture.set(record.fixtureId, list);
  }

  return fixtures.map((fixture) => {
    // A scheduled fixture is assessed live on every request. The log is only a
    // fallback for the paths that never assess a kicked-off match.
    if (fixture.status === 'Scheduled' && !options.includeScheduled) return fixture;
    const records = byFixture.get(fixture.id);
    if (!records || records.length === 0) return fixture;

    const byMarketId = new Map(
      records.map((record) => [record.marketId, record])
    );
    let attached = false;
    const attach = (market: MarketOption): MarketOption => {
      if (market.framework) {
        attached = true;
        return market;
      }
      const record = byMarketId.get(market.id);
      // A recaptured price is a new decision. Replaying the old edge/EV onto
      // it would present stale numbers as if they belonged to this price.
      if (
        !record ||
        Math.abs(record.odds - market.odds) > 0.005
      ) {
        return market;
      }
      attached = true;
      return { ...market, framework: assessmentFromDecision(record) };
    };

    const markets = fixture.markets.map(attach);
    const allMarkets = fixture.allMarkets?.map(attach);
    const model = attached
      ? records.find((record) => record.model)?.model ?? null
      : null;
    return {
      ...fixture,
      ...(model
        ? { modelXgHome: model.lambdaHome, modelXgAway: model.lambdaAway }
        : {}),
      markets,
      allMarkets,
      framework:
        fixture.framework ??
        (attached ? summaryFromDecisions(records) : undefined),
    };
  });
}
