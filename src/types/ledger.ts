import type {
  AccaLeg,
  AccaStrategy,
  PriceQuality,
  SettlementStatus,
} from './fixtures.ts';

/**
 * Server-side shadow ledger.
 *
 * The app records the tickets its own engine would have produced, before the
 * user edits anything. Because no money is involved, every strategy and leg
 * budget can be tracked side by side, including the ones we expect to lose.
 * That is the only honest way to find a positive-ROI subset instead of
 * guessing from a handful of user-saved slips.
 */

/** `roi` tickets come from the promoted positive-ROI whitelist, not the strategy engine. */
export type LedgerTicketKind = 'strategy' | 'shape' | 'roi';

export interface LedgerLeg extends AccaLeg {
  priceQuality: PriceQuality;
  /** Model probability at decision time (fraction). */
  modelProbability?: number | null;
  /** De-vigged market probability at decision time (fraction). */
  noVigProbability?: number | null;
  /** Leg model EV: pModel × odds − 1 (fraction). */
  ev?: number | null;
  /** Market family used by the exposure limits. */
  marketFamily?: string;
  /** Settled result of this leg, filled when the fixture finishes. */
  result?: SettlementStatus;
  /** Latest pre-kickoff price seen for this selection, used for CLV. */
  closingOdds?: number;
  closingPricedAt?: string;
  /** Exact capture timestamp of the placed price, when the fixture supplied it. */
  placedPricedAt?: string;
}

export interface LedgerTicket {
  id: string;
  dateIso: string;
  createdAt: string;
  kind: LedgerTicketKind;
  strategy: AccaStrategy;
  label: string;
  targetOdds: number;
  maxLegs: number;
  priceQuality: PriceQuality;
  legCount: number;
  totalOdds: number;
  fairProbability: number | null;
  /** Flat one-unit stake keeps every shadow ticket comparable. */
  stake: number;
  status: SettlementStatus;
  settledAt?: string;
  settledReturn?: number;
  closingTotalOdds?: number;
  /** Percent beat/miss versus the closing total: (placed ÷ closing) − 1. */
  clvPct?: number;
  /**
   * What the structural EV gate would have said about this ticket. The ledger
   * still records every leg budget so the gate itself can be graded later;
   * these fields let the summary separate "would recommend" from "measured".
   */
  guardRecommended?: boolean;
  /** Fair chance minus break-even, in percentage points. */
  guardEdgePts?: number;
  /** Leg count the gate would have kept. */
  guardLegCap?: number;
  /**
   * Joint model probability (fraction) at decision time, with the fair odds
   * and model EV of the whole ticket. Logged for every ticket so calibration
   * can be reviewed by probability bucket later.
   */
  jointProbability?: number | null;
  fairOdds?: number | null;
  ticketEv?: number | null;
  /** Every leg cleared the hard p × odds − 1 EV gate. */
  legEvGatePassed?: boolean;
  /** One leg per match, max two per league, no family above 40%. */
  exposureOk?: boolean;
  /**
   * Fractional-Kelly stake suggestion and the raw fraction before caps, as
   * fractions of bankroll. A sub-20% joint chance is flagged as a lottery
   * ticket and capped much lower.
   */
  stakePct?: number;
  kellyStakePct?: number;
  lottery?: boolean;
  /**
   * Would this ticket have passed the framework gates, measured at write time
   * from the per-leg assessments. Instrumentation for policy evaluation: the
   * ledger stays an unfiltered record, but every ticket can be filtered by
   * what the gates would have done with it.
   */
  gates?: LedgerTicketGates;
  legs: LedgerLeg[];
}

export interface LedgerTicketGates {
  /** Every leg carries a framework assessment. */
  assessed: boolean;
  /** Every leg is framework-qualified, not merely assessed or value-positive. */
  qualified: boolean;
  /** Every leg clears the de-vigged probability floor at decision time. */
  fairProbability: boolean;
  /** Leg count is inside the product cap. */
  legCap: boolean;
  /** Every leg carries a value assessment with no gate hard-failure. */
  value: boolean;
  /** Every assessed leg has positive stressed EV. */
  stressEv: boolean;
  /** Every assessed leg clears the minimum confidence class. */
  confidence: boolean;
  /** All of the above: the ticket as a whole would have been eligible. */
  pass: boolean;
}

export interface LedgerFile {
  version: 1;
  updatedAt: string;
  tickets: LedgerTicket[];
}

export interface LedgerStats {
  tickets: number;
  won: number;
  lost: number;
  voided: number;
  live: number;
  pending: number;
  decided: number;
  hitRate: number | null;
  /** 100 ÷ average decided odds. The hit rate needed to break even. */
  breakEvenHitRate: number | null;
  settledStake: number;
  returns: number;
  netPnl: number;
  roi: number | null;
  avgOdds: number;
  avgLegs: number;
  avgFairProbability: number | null;
  avgClv: number | null;
}

export interface LedgerBreakdownRow extends LedgerStats {
  key: string;
  label: string;
}

export interface LedgerSummary extends LedgerStats {
  generatedAt: string;
  updatedAt: string;
  /** Echoes the day filter applied by the UI. `null` means inception-to-date. */
  dateIso: string | null;
  /** Every day in the ledger, newest first, independent of the active filter. */
  availableDates: string[];
  byVariant: LedgerBreakdownRow[];
  byLegCount: LedgerBreakdownRow[];
  byPriceQuality: LedgerBreakdownRow[];
  recent: LedgerTicket[];
}
