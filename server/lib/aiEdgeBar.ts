import type { AiPerformanceSourceRow } from '../../src/types/ai.ts';

/**
 * The written bar for ever claiming the AI Desk has an edge over the market.
 *
 * Why these four checks, and why all four together:
 *
 *   - Only LIVE snapshots count. Replayed (`+backfill`) snapshots are produced
 *     by the current model looking at past slates, so they are in-sample by
 *     construction and can never establish an edge.
 *   - 300 settled picks: at a ~35% hit rate that is roughly a ±5 point
 *     standard error, enough that a positive ROI is not just a lucky week.
 *   - ROI > 0 at a flat stake: the simplest unflattering measure. A positive
 *     CLV is corroborating evidence, not a substitute.
 *   - Brier(model) <= Brier(market): the ensemble must be at least as
 *     calibrated as the de-vigged book on the same picks. If the market is
 *     better calibrated, any "edge" is a modelling artefact.
 *   - Residual-edge AUC >= 0.55: the model's DEVIATION from the market must
 *     rank winners above losers. High AUC for pModel alone only proves it
 *     copied the market's ordering; this measures the part it added.
 *
 * Until every check passes on the CURRENT model version, no edge language is
 * allowed in the product, and the desk is described as analysis and slip
 * construction only. A model-version bump resets the sample: the archive is
 * filtered by version, so old evidence cannot carry over.
 */
export const AI_EDGE_BAR = {
  minLiveSettledPicks: 300,
  minLiveRoiPct: 0,
  maxLiveBrierDelta: 0,
  minLiveResidualAuc: 0.55,
} as const;

/** The live-only evidence the bar is judged on. */
export interface AiEdgeEvidence {
  liveSettledPicks: number;
  liveRoiPct: number | null;
  brierModel: number | null;
  brierFair: number | null;
  residualAuc: number | null;
}

export type AiEdgeCheckKey = 'sample' | 'roi' | 'calibration' | 'residual';

export interface AiEdgeCheck {
  key: AiEdgeCheckKey;
  label: string;
  value: string;
  target: string;
  passed: boolean;
}

export interface AiEdgeVerdict {
  passed: boolean;
  checks: AiEdgeCheck[];
}

const fmt = (value: number | null, digits: number, suffix = ''): string =>
  value === null ? 'n/a' : `${value.toFixed(digits)}${suffix}`;

/** Judge the bar. Empty evidence fails closed: absence is never a pass. */
export function evaluateAiEdgeBar(evidence: AiEdgeEvidence): AiEdgeVerdict {
  const brierDelta =
    evidence.brierModel === null || evidence.brierFair === null
      ? null
      : evidence.brierModel - evidence.brierFair;

  const checks: AiEdgeCheck[] = [
    {
      key: 'sample',
      label: 'Live settled picks',
      value: String(evidence.liveSettledPicks),
      target: `≥ ${AI_EDGE_BAR.minLiveSettledPicks}`,
      passed: evidence.liveSettledPicks >= AI_EDGE_BAR.minLiveSettledPicks,
    },
    {
      key: 'roi',
      label: 'Live flat-stake ROI',
      value: fmt(evidence.liveRoiPct, 1, '%'),
      target: `> ${AI_EDGE_BAR.minLiveRoiPct}%`,
      passed:
        evidence.liveRoiPct !== null && evidence.liveRoiPct > AI_EDGE_BAR.minLiveRoiPct,
    },
    {
      key: 'calibration',
      label: 'Brier model − market',
      value: fmt(brierDelta, 4),
      target: `≤ ${AI_EDGE_BAR.maxLiveBrierDelta}`,
      passed: brierDelta !== null && brierDelta <= AI_EDGE_BAR.maxLiveBrierDelta,
    },
    {
      key: 'residual',
      label: 'Residual edge AUC',
      value: fmt(evidence.residualAuc, 3),
      target: `≥ ${AI_EDGE_BAR.minLiveResidualAuc}`,
      passed:
        evidence.residualAuc !== null &&
        evidence.residualAuc >= AI_EDGE_BAR.minLiveResidualAuc,
    },
  ];

  return { passed: checks.every((check) => check.passed), checks };
}

/** Read the bar from the live split of a performance report. */
export function evidenceFromSourceRow(
  row: AiPerformanceSourceRow | undefined
): AiEdgeEvidence {
  return {
    liveSettledPicks: row?.settled ?? 0,
    liveRoiPct: row?.roiPct ?? null,
    brierModel: row?.brierModel ?? null,
    brierFair: row?.brierFair ?? null,
    residualAuc: row?.residualAuc ?? null,
  };
}
