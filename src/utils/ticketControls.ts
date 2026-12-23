import type { TicketVariantConfig } from '../types/analytics.ts';
import type { AccaStrategy } from '../types/fixtures.ts';
import { MAX_RECOMMENDED_LEGS } from './ticketGuard.ts';
import { TICKET_SHAPES } from './ticketShapes.ts';

/**
 * The values offered by the accumulator slip, kept in one place so the ticket
 * builder and its inception-to-date replay can never drift apart. Changing a
 * preset here changes both what the user can click and what gets measured.
 *
 * High-Yield was removed from the selectable strategies: over 190 settled
 * shadow tickets it lost 61.5% ROI (t = -5.7) with a median ticket price of
 * 20.79. Its history stays in the ledger for research; the product no longer
 * offers it.
 */
export const TICKET_STRATEGY_OPTIONS: ReadonlyArray<{
  id: AccaStrategy;
  label: string;
}> = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'goals', label: 'Goals' },
  { id: 'probability', label: 'Most Likely' },
];

/** The slip's "Min Odds" buttons are builder targets, not filter thresholds. */
export const TICKET_TARGET_ODDS_OPTIONS: readonly number[] = [3.5, 5, 10];

/**
 * Leg-budget sensitivity used only by the ticket replay. The slip itself has
 * no Max legs control: the target decides how many legs a ticket needs.
 */
export const TICKET_MAX_LEGS_OPTIONS: readonly number[] = Array.from(
  { length: MAX_RECOMMENDED_LEGS - 1 },
  (_, index) => index + 2
);

export const DEFAULT_TICKET_MIN_ODDS = 3.5;
/** Standard production ticket shape: 2–5 legs, sixth only at 85%+ average. */
export const DEFAULT_TICKET_MAX_LEGS = MAX_RECOMMENDED_LEGS;

/**
 * The Min Odds row only offers the named bands. A target saved by an older
 * build (or an old shape) is moved to the nearest band, so the slip never
 * shows a price with no selected control behind it.
 */
export function nearestTicketTarget(value: number): number {
  return TICKET_TARGET_ODDS_OPTIONS.reduce(
    (best, option) =>
      Math.abs(option - value) < Math.abs(best - value) ? option : best,
    TICKET_TARGET_ODDS_OPTIONS[0]
  );
}

export const strategyLabel = (strategy: AccaStrategy): string =>
  TICKET_STRATEGY_OPTIONS.find((option) => option.id === strategy)?.label ??
  strategy;

export function normalizeTicketControls(
  input: { strategy?: unknown; minOdds?: unknown; maxLegs?: unknown } = {}
): { strategy: AccaStrategy; minOdds: number; maxLegs: number } {
  const strategy = TICKET_STRATEGY_OPTIONS.find(
    (option) => option.id === input.strategy
  )?.id ?? 'balanced';
  // Legacy preferences can hold a target that is no longer one of the buttons.
  // Keep it for the "current shape" row instead of silently describing a
  // different ticket; the fixed options still drive the comparison tables.
  const minOdds =
    typeof input.minOdds === 'number' &&
    Number.isFinite(input.minOdds) &&
    input.minOdds >= 1.5 &&
    input.minOdds <= 100
      ? Math.round(input.minOdds * 100) / 100
      : DEFAULT_TICKET_MIN_ODDS;
  const maxLegs =
    typeof input.maxLegs === 'number' &&
    Number.isInteger(input.maxLegs) &&
    input.maxLegs >= 2 &&
    input.maxLegs <= MAX_RECOMMENDED_LEGS
      ? input.maxLegs
      : DEFAULT_TICKET_MAX_LEGS;
  return { strategy, minOdds, maxLegs };
}

export interface TicketVariants {
  shapes: TicketVariantConfig[];
  strategies: TicketVariantConfig[];
  odds: TicketVariantConfig[];
  legs: TicketVariantConfig[];
  current: TicketVariantConfig;
}

/** "3 legs" for a fixed budget, "auto (max 5)" when the target decides. */
function legsCopy(maxLegs?: number): string {
  return maxLegs === undefined ? 'auto legs (max 5)' : `${maxLegs} legs`;
}

function legsField(maxLegs?: number): { maxLegs: number } | Record<string, never> {
  return maxLegs === undefined ? {} : { maxLegs };
}

/**
 * Every slip control becomes one replayable variant. Single-control tables hold
 * the other controls fixed at the values currently on the slip, so a change
 * in ROI can be attributed to the control being examined.
 *
 * Strategy and odds rows are replayed with the policy's automatic leg count
 * (2–5 legs). The legs rows stay as a historical sensitivity table: they are
 * the evidence behind the 2–5 leg cap.
 */
export function buildTicketVariants(
  strategy: AccaStrategy,
  minOdds: number,
  maxLegs: number
): TicketVariants {
  const current: TicketVariantConfig = {
    id: 'current',
    group: 'current',
    label: 'Your current shape',
    strategy,
    targetOdds: minOdds,
    maxLegs,
    description: `${strategyLabel(strategy)} · ${minOdds.toFixed(2)}+ · ${legsCopy(maxLegs)}`,
  };

  return {
    shapes: TICKET_SHAPES.filter((shape) => !shape.marketTier).map((shape) => ({
      id: `shape:${shape.id}`,
      group: 'shape' as const,
      label: shape.label,
      strategy: shape.strategy,
      targetOdds: shape.targetOdds,
      ...legsField(shape.maxLegs),
      description: shape.description,
    })),
    strategies: TICKET_STRATEGY_OPTIONS.map((option) => ({
      id: `strategy:${option.id}`,
      group: 'strategy' as const,
      label: option.label,
      strategy: option.id,
      targetOdds: minOdds,
      description: `${option.label} · ${minOdds.toFixed(2)}+ · auto legs (max 5)`,
    })),
    odds: TICKET_TARGET_ODDS_OPTIONS.map((value) => ({
      id: `odds:${value}`,
      group: 'odds' as const,
      label: `${value.toFixed(2)}+`,
      strategy,
      targetOdds: value,
      description: `${strategyLabel(strategy)} · ${value.toFixed(2)}+ · auto legs (max 5)`,
    })),
    legs: TICKET_MAX_LEGS_OPTIONS.map((value) => ({
      id: `legs:${value}`,
      group: 'legs' as const,
      label: `${value} legs`,
      strategy,
      targetOdds: minOdds,
      maxLegs: value,
      description: `${strategyLabel(strategy)} · ${minOdds.toFixed(2)}+ · ${value} legs`,
    })),
    current,
  };
}
