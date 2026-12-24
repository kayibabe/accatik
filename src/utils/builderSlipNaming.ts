import type {
  AccaStrategy,
  BuilderSlipFilters,
  MarketTicketTierId,
} from '../types/fixtures.ts';
import { strategyLabel } from './ticketControls.ts';
import { TICKET_SHAPES, matchTicketShape } from './ticketShapes.ts';

/** Capture the controls behind an Accumulator Ticket slip. */
export function builderFiltersFromControls(
  strategy: AccaStrategy,
  minOdds: number,
  marketTier: MarketTicketTierId | null
): BuilderSlipFilters {
  const shape = matchTicketShape(strategy, minOdds, marketTier);
  return {
    shape: shape?.id ?? 'custom',
    strategy,
    minOdds,
    marketTier,
  };
}

/**
 * Name carried from the Accumulator Ticket through Ticket Review and Saved
 * Slips. A matched preset label already fixes strategy and target, so it is
 * used directly; a custom shape lists the selected strategy and min odds.
 */
export function builderSlipName(filters: BuilderSlipFilters): string {
  if (filters.shape === 'custom') {
    return `Slate · Custom · ${strategyLabel(filters.strategy)} · ${filters.minOdds.toFixed(2)}+`;
  }
  const shape = TICKET_SHAPES.find((entry) => entry.id === filters.shape);
  const label = shape?.label ?? filters.shape;
  return `Slate · ${label}`;
}
