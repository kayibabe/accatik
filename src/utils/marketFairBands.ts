import type { MarketOption } from '../types/fixtures.ts';

/**
 * De-vigged Market fair % bands used to filter Goals selections.
 *
 * Bands are half-open on the stored one-decimal percentage, except the top
 * band which also accepts a rounded 100. They apply to Goals selections only:
 * a band narrows goal markets by their fair probability and leaves every
 * other market family untouched.
 */
export const MARKET_FAIR_BANDS = [
  { id: '50-59.9', label: '50–59.9%', min: 50, max: 60 },
  { id: '60-69.9', label: '60–69.9%', min: 60, max: 70 },
  { id: '70-79.9', label: '70–79.9%', min: 70, max: 80 },
  { id: '80-89.9', label: '80–89.9%', min: 80, max: 90 },
  { id: '90-99.9', label: '90–99.9%', min: 90, max: 100 },
] as const;

export type MarketFairBandId = (typeof MARKET_FAIR_BANDS)[number]['id'];

export const MARKET_FAIR_BAND_IDS: readonly MarketFairBandId[] =
  MARKET_FAIR_BANDS.map((band) => band.id);

const BAND_ID_SET = new Set<string>(MARKET_FAIR_BAND_IDS);

/** Validates a persisted list into canonical band order, dropping unknowns. */
export function parseMarketFairBands(value: unknown): MarketFairBandId[] {
  if (!Array.isArray(value)) return [];
  const picked = new Set<MarketFairBandId>();
  for (const item of value) {
    if (typeof item === 'string' && BAND_ID_SET.has(item)) {
      picked.add(item as MarketFairBandId);
    }
  }
  return MARKET_FAIR_BAND_IDS.filter((id) => picked.has(id));
}

/** The band containing one Market fair % value, or null outside all bands. */
export function marketFairBandFor(
  probability: number | null | undefined
): MarketFairBandId | null {
  if (typeof probability !== 'number' || !Number.isFinite(probability)) {
    return null;
  }
  const band = MARKET_FAIR_BANDS.find(
    ({ min, max }) =>
      probability >= min &&
      (max === 100 ? probability <= max : probability < max)
  );
  return band?.id ?? null;
}

/** True when a probability falls in any selected band. Empty bands = any. */
export function inMarketFairBands(
  probability: number | null | undefined,
  bands: readonly MarketFairBandId[]
): boolean {
  if (bands.length === 0) return true;
  const band = marketFairBandFor(probability);
  return band !== null && bands.includes(band);
}

export function marketFairBandLabel(id: MarketFairBandId): string {
  return (
    MARKET_FAIR_BANDS.find((band) => band.id === id)?.label ?? id
  );
}

/** The fair probability a market's band is read from (de-vigged first). */
export function marketFairProbability(market: MarketOption): number | null {
  const value = market.fairProbability ?? market.impliedProbability;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
