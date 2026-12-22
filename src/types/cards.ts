/**
 * Card-market forecast shared by the slate, the match detail package and the UI.
 *
 * The mean is a base rate for the match, not a guarantee: it blends what the
 * referee, the competition and the two teams have done in the archive, and the
 * line probabilities come from a negative-binomial distribution around it.
 */

export type CardsForecastSource =
  | 'referee'
  | 'teams'
  | 'competition'
  | 'global';

export interface CardsLineProbability {
  /** Half line, e.g. 3.5 cards. */
  line: number;
  /** P(total cards > line), 0-1. */
  over: number;
  /** P(total cards < line), 0-1. */
  under: number;
}

export interface CardsForecast {
  /** Mean total cards (yellow + red) expected in the match. */
  expectedCards: number;
  /** Strongest input behind the mean. */
  source: CardsForecastSource;
  /** Matches behind that strongest input. */
  sampleSize: number;
  /** Negative-binomial dispersion: variance = mean + dispersion * mean^2. */
  dispersion: number;
  /** Central 80% range of total cards. Absent on older archived forecasts. */
  rangeLow?: number;
  rangeHigh?: number;
  /**
   * True only when the model's holdout beat a constant average on both log
   * loss and Brier score. Absent on older archived forecasts, which are
   * treated as not validated.
   */
  validated?: boolean;
  /** Over/under probability at the standard half lines. */
  lines: CardsLineProbability[];
  /** Human-readable provenance, safe to show as a title or a footnote. */
  note: string;
}
