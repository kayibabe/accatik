/** Referee history shapes shared by the archive reader and the match detail UI. */

export interface RefereeMatchRecord {
  fixtureId: string;
  dateIso: string;
  referee: string;
  competition: string;
  homeTeam: string;
  awayTeam: string;
  /** `2-1` when the archive has a final score. */
  score: string | null;
  yellow: number;
  red: number;
  /** Yellow + red; every card shown counts once. */
  cards: number;
}

export interface RefereeHistorySummary {
  matches: number;
  cardsPerMatch: number | null;
  yellowPerMatch: number | null;
  redPerMatch: number | null;
}

/** One referee's record, with every archived match behind the averages. */
export interface RefereeHistoryDetail extends RefereeHistorySummary {
  name: string;
  /** Newest first. */
  fixtures: RefereeMatchRecord[];
}
