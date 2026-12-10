import type { O25BacktestSummary, O25ScanRow } from '../types/o25.ts';

/**
 * Flat-stake settlement for the Over 2.5 scanner.
 *
 * Only prematch-priced qualifiers are staked: a price first captured after
 * kickoff is a backfill, not a bet that could have been placed. Pending and
 * live fixtures carry no stake and do not dilute the settled ROI.
 */
export function summariseO25Backtest(rows: O25ScanRow[]): O25BacktestSummary {
  const staked = rows.filter((row) => row.priceQuality === 'prematch');
  let wins = 0;
  let losses = 0;
  let voids = 0;
  let pending = 0;
  let live = 0;
  let returns = 0;
  let oddsSum = 0;

  for (const row of staked) {
    if (row.selectionResult === 'Win') {
      wins += 1;
      returns += row.odds;
      oddsSum += row.odds;
    } else if (row.selectionResult === 'Lost') {
      losses += 1;
      oddsSum += row.odds;
    } else if (row.selectionResult === 'Void') {
      voids += 1;
      returns += 1;
      oddsSum += row.odds;
    } else if (row.selectionResult === 'Live') {
      live += 1;
    } else {
      pending += 1;
    }
  }

  const settled = wins + losses + voids;
  const decided = wins + losses;
  const stake = settled;
  const netPnl = Math.round((returns - stake) * 100) / 100;

  return {
    stakeUnit: 1,
    scope: 'prematch-priced qualifiers',
    picks: rows.length,
    settled,
    wins,
    losses,
    voids,
    pending,
    live,
    hitRate: decided > 0 ? Math.round((wins / decided) * 1000) / 10 : null,
    stake,
    returns: Math.round(returns * 100) / 100,
    netPnl,
    roi: stake > 0 ? Math.round((netPnl / stake) * 1000) / 10 : null,
    avgOdds: settled > 0 ? Math.round((oddsSum / settled) * 100) / 100 : null,
  };
}
