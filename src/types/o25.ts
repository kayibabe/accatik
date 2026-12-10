import type { SettlementStatus } from './fixtures.ts';

/** One qualifying Over 2.5 Goals row produced by `scripts/find-o25.ts`. */
export interface O25ScanRow {
  dateIso: string;
  fixtureId: string;
  match: string;
  competition: string;
  country: string;
  kickoff: string;
  odds: number;
  bookmaker: string | null;
  pModel: number;
  pFair: number | null;
  edge: number | null;
  ev: number | null;
  evStress: number | null;
  fairOdds: number | null;
  modelXgHome: number | null;
  modelXgAway: number | null;
  confidence: string;
  status: string;
  reasonCodes: string[];
  flags: string[];
  oddsAgeSeconds: number | null;
  priceQuality: string | null;
  /** Archived fixture state at scan time: Scheduled, Live, Finished or Void. */
  matchStatus: string;
  /** Final score from the archive, e.g. `0-1`; null when not published. */
  matchResult: string | null;
  /** Result of the Over 2.5 selection against that score. */
  selectionResult: SettlementStatus;
}

/** Flat one-unit settlement of the qualifying rows, using archived scores. */
export interface O25BacktestSummary {
  stakeUnit: number;
  scope: string;
  /** All qualifying rows in the scan, including any still pending. */
  picks: number;
  /** Rows with Win, Lost or Void settlement. Pending and Live are excluded. */
  settled: number;
  wins: number;
  losses: number;
  voids: number;
  pending: number;
  live: number;
  /** Wins / decided picks (voids excluded); null until one settles. */
  hitRate: number | null;
  /** One unit per settled pick; pending and live picks carry no stake. */
  stake: number;
  returns: number;
  netPnl: number;
  roi: number | null;
  avgOdds: number | null;
}

/** Full payload written to `data/o25-scans/o25-<dates>.json`. */
export interface O25ScanPayload {
  generatedAt: string;
  criteria: {
    selectionKey: string;
    minOdds: number;
    minPModel: number;
    frameworkQualifiedOnly: boolean;
    prematchOnly: boolean;
  };
  dates: string[];
  summary: {
    slates: number;
    fixturesChecked: number;
    o25MarketsChecked: number;
    qualifying: number;
    nearMisses: number;
  };
  rows: O25ScanRow[];
  nearMisses: O25ScanRow[];
  /** Flat-stake backtest of the qualifying rows; older scans may omit it. */
  backtest?: O25BacktestSummary | null;
}

/** Index entry for one saved scan file, used by the view's scan picker. */
export interface O25ScanIndexEntry {
  label: string;
  dateFrom: string | null;
  dateTo: string | null;
  generatedAt: string;
  qualifying: number;
  minOdds: number;
  minPModel: number;
  /** The canonical all-archive cache, selected by default by the API. */
  isBackfill: boolean;
}
