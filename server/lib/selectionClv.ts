import type { Fixture, MarketOption } from '../../src/types/fixtures.ts';
import type { LedgerFile } from '../../src/types/ledger.ts';
import {
  evaluateMarketSettlement,
  isDecidedSettlement,
} from '../../src/utils/accaMath.ts';
import { resolveMarketSelection } from '../../src/utils/marketSelection.ts';

/**
 * Selection-level closing-line value from immutable ledger observations.
 *
 * The placed quote is `leg.odds` at `leg.placedPricedAt`; the close is
 * `leg.closingOdds` at `leg.closingPricedAt`. Archived market odds are not a
 * substitute: scheduled recaptures replace them, often with the close itself.
 * Legacy legs without an exact placed timestamp count toward coverage but are
 * never assigned a fabricated CLV.
 */
export interface SelectionClvRow {
  key: string;
  label: string;
  total: number;
  covered: number;
  positive: number;
  sumPct: number;
}

export interface SelectionClvSummary {
  total: number;
  covered: number;
  positive: number;
  sumPct: number;
  bySelection: SelectionClvRow[];
}

interface MutableRow extends SelectionClvRow {}

export function computeSelectionClv(
  ledger: LedgerFile,
  fixturesById: Map<string, Fixture>
): SelectionClvSummary {
  const rows = new Map<string, MutableRow>();
  const seen = new Set<string>();
  let total = 0;
  let covered = 0;
  let positive = 0;
  let sumPct = 0;

  const tickets = [...ledger.tickets].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  for (const ticket of tickets) {
    if (ticket.status !== 'Win' && ticket.status !== 'Lost') continue;
    for (const leg of ticket.legs) {
      if (leg.priceQuality !== 'prematch' || leg.marketType === 'Draw No Bet') {
        continue;
      }
      const legKey = `${leg.fixtureId}:${leg.marketId}`;
      if (seen.has(legKey)) continue;
      const fixture = fixturesById.get(leg.fixtureId);
      if (!fixture) continue;
      const market: MarketOption = {
        id: leg.marketId,
        marketType: leg.marketType,
        label: leg.marketLabel,
        odds: leg.odds,
        impliedProbability: leg.impliedProbability,
        rationale: leg.rationale,
      };
      const outcome = evaluateMarketSettlement(fixture, market);
      if (!isDecidedSettlement(outcome) || outcome === 'Void') continue;
      seen.add(legKey);

      const selection = resolveMarketSelection(market, fixture);
      const row = rows.get(selection.key) ?? {
        key: selection.key,
        label: selection.label,
        total: 0,
        covered: 0,
        positive: 0,
        sumPct: 0,
      };
      rows.set(selection.key, row);
      row.total += 1;
      total += 1;

      if (
        typeof leg.closingOdds !== 'number' ||
        leg.closingOdds <= 1 ||
        leg.odds <= 1 ||
        !leg.placedPricedAt ||
        !leg.closingPricedAt ||
        !Number.isFinite(fixture.kickoffTimestamp)
      ) {
        continue;
      }
      const placedMs = Date.parse(leg.placedPricedAt);
      const closingMs = Date.parse(leg.closingPricedAt);
      const kickoffMs = fixture.kickoffTimestamp as number;
      if (
        !Number.isFinite(placedMs) ||
        !Number.isFinite(closingMs) ||
        placedMs >= kickoffMs ||
        closingMs < placedMs ||
        closingMs >= kickoffMs
      ) {
        continue;
      }

      const clvPct = (leg.odds / leg.closingOdds - 1) * 100;
      row.covered += 1;
      row.sumPct += clvPct;
      if (clvPct > 0) row.positive += 1;
      covered += 1;
      sumPct += clvPct;
      if (clvPct > 0) positive += 1;
    }
  }

  return {
    total,
    covered,
    positive,
    sumPct,
    bySelection: [...rows.values()].sort(
      (a, b) => b.covered - a.covered || b.total - a.total || a.key.localeCompare(b.key)
    ),
  };
}
