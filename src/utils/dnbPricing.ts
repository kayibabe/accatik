import type { Fixture, MarketOption } from '../types/fixtures.ts';
import { resolveMarketSelection } from './marketSelection.ts';
import { marketProbability } from './probability.ts';

/**
 * Draw No Bet pricing history and model-vs-price measurement.
 *
 * Until the feed fix landed on 2026-12-12 (commit 6c0d209 switched sourcing to
 * feed bet id 2, true full-match DNB), the archive stored First Half Winner
 * prices (feed bet id 13) under the "Draw No Bet" label. Settling those against
 * the full-time score turns roughly a quarter of rows into phantom "Void"
 * results, which inflates DNB ROI. Analytics therefore date-stamp every DNB
 * row: pre-fix rows are treated as the First Half Winner prices they were,
 * post-fix rows settle as genuine full-match DNB.
 *
 * The module also carries the model-vs-book measurement for the DNB market.
 * The flat-stake replay shows the model is roughly calibrated but not sharper
 * than the book, so a probability floor alone cannot be profitable on DNB;
 * edge has to be measured as model probability against the offered price.
 */

/** First archive date whose DNB prices are genuine full-match quotes. */
export const DNB_FEED_FIX_DATE = '2026-12-12';

export type DnbPriceKind =
  /** Pre-fix rows: prices were First Half Winner quotes, not DNB. */
  | 'fh-winner'
  /** Post-fix rows: genuine full-match Draw No Bet prices. */
  | 'ft-dnb';

/** Which rules an archived DNB row's prices actually carried, by matchday. */
export function dnbPriceKind(dateIso: string): DnbPriceKind {
  return dateIso < DNB_FEED_FIX_DATE ? 'fh-winner' : 'ft-dnb';
}

export type DnbSide = 'home' | 'away';

/** `DNB-1` backs the home side, `DNB-2` the away side; null when not a DNB tile. */
export function dnbMarketSide(
  market: MarketOption,
  fixture?: Fixture
): DnbSide | null {
  const key = resolveMarketSelection(market, fixture).key;
  if (key === 'DNB-1') return 'home';
  if (key === 'DNB-2') return 'away';
  return null;
}

/**
 * Model-derived DNB probability (percent): the model's share of decisive
 * outcomes, `P(side) / (P(home) + P(away))`. A draw voids the bet, so the
 * relevant question is "who wins if someone wins". Null when the fixture has
 * no usable model or the model prices no decisive outcome.
 */
export function dnbModelProbability(
  fixture: Fixture,
  side: DnbSide
): number | null {
  const probabilities = fixture.modelProbabilities;
  if (!probabilities) return null;
  const home = probabilities.home;
  const away = probabilities.away;
  if (typeof home !== 'number' || typeof away !== 'number') return null;
  const decisive = home + away;
  if (!(decisive > 0)) return null;
  const value = ((side === 'home' ? home : away) / decisive) * 100;
  return Math.round(value * 10) / 10;
}

/**
 * Model-over-book gap in percentage points for one DNB market: the model's
 * renormalized DNB probability minus the market's margin-adjusted fair
 * probability. Null when either side is unmeasurable. Positive means the model
 * likes the side more than the (de-vigged) book does.
 */
export function dnbModelEdge(
  fixture: Fixture,
  market: MarketOption
): number | null {
  const side = dnbMarketSide(market, fixture);
  if (!side) return null;
  const model = dnbModelProbability(fixture, side);
  if (model === null) return null;
  const probability = marketProbability(market);
  if (!Number.isFinite(probability)) return null;
  return Math.round((model - probability) * 10) / 10;
}

/**
 * Expected value of one DNB bet per unit staked, in percent, from the model's
 * unconditional win probabilities: `P(win) x (odds - 1) - P(lose)`. A draw
 * returns the stake and contributes zero, so it drops out of the equation.
 * Null when the fixture has no usable model.
 */
export function dnbEvPct(fixture: Fixture, market: MarketOption): number | null {
  const side = dnbMarketSide(market, fixture);
  if (!side) return null;
  const probabilities = fixture.modelProbabilities;
  if (!probabilities) return null;
  const home = probabilities.home;
  const away = probabilities.away;
  if (typeof home !== 'number' || typeof away !== 'number') return null;
  const pWin = side === 'home' ? home : away;
  const pLose = side === 'home' ? away : home;
  return Math.round((pWin * market.odds - pWin - pLose) * 10) / 10;
}

export type DnbSettlement = 'Win' | 'Lost' | 'Void' | 'Pending';

/**
 * Settles one DNB side under the rules its prices actually carried: pre-fix
 * rows are First Half Winner quotes (the side leading at half-time wins, a
 * half-time draw loses, no void), post-fix rows settle against the full-time
 * score with a draw voiding the bet. Pending when the relevant score is
 * missing, so callers can exclude the row rather than guess.
 */
export function settleDnbSide(
  fixture: Fixture,
  side: DnbSide,
  kind: DnbPriceKind
): DnbSettlement {
  if (fixture.status === 'Void') return 'Void';
  if (fixture.status !== 'Finished') return 'Pending';
  const score = fixture.score;
  if (kind === 'fh-winner') {
    const htHome = score?.halftimeHome;
    const htAway = score?.halftimeAway;
    if (typeof htHome !== 'number' || typeof htAway !== 'number') {
      return 'Pending';
    }
    const sideScore = side === 'home' ? htHome : htAway;
    const otherScore = side === 'home' ? htAway : htHome;
    return sideScore > otherScore ? 'Win' : 'Lost';
  }
  const home = score?.home;
  const away = score?.away;
  if (typeof home !== 'number' || typeof away !== 'number') return 'Pending';
  if (home === away) return 'Void';
  const sideScore = side === 'home' ? home : away;
  const otherScore = side === 'home' ? away : home;
  return sideScore > otherScore ? 'Win' : 'Lost';
}
