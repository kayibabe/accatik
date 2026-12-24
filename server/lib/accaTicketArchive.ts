import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  AccaLeg,
  AccaStrategy,
  BuilderSlipFilters,
  Fixture,
  MarketTicketTierId,
} from '../../src/types/fixtures.ts';
import { calculateTotalOdds } from '../../src/utils/accaMath.ts';
import { buildRecommendedAcca } from '../../src/utils/accaEngine.ts';
import {
  builderFiltersFromControls,
  builderSlipName,
} from '../../src/utils/builderSlipNaming.ts';
import { buildMarketTicketPortfolio } from '../../src/utils/marketAcca.ts';
import { inferPriceQuality } from '../../src/utils/priceQuality.ts';
import {
  TICKET_STRATEGY_OPTIONS,
  TICKET_TARGET_ODDS_OPTIONS,
} from '../../src/utils/ticketControls.ts';
import { guardTicket } from '../../src/utils/ticketGuard.ts';
import { TICKET_SHAPES } from '../../src/utils/ticketShapes.ts';
import { updateJsonAtomic } from './atomicWrite.ts';

/**
 * Durable per-matchday archive of Accumulator Ticket slips.
 *
 * A builder slip is generated server-side from the same frozen slate the user
 * sees, and is written to `data/acca-tickets/YYYY-MM-DD.json` before the
 * matchday is lost to later price refreshes. Each record keeps the slip's
 * display name alongside its structured builderFilters, so a future review can
 * find exactly which shape, strategy and target produced the legs.
 *
 * Writes are upserts by snapshot id, so repeated slate requests can never
 * duplicate an identical generated slip.
 */

export const ACCA_TICKET_ARCHIVE_SCHEMA = '1.0';

export interface AccaTicketArchiveRecord {
  snapshotId: string;
  dateIso: string;
  name: string;
  filters: BuilderSlipFilters;
  strategy: AccaStrategy;
  marketTier: MarketTicketTierId | null;
  generatedAt: string;
  firstSeenAt: string;
  updatedAt: string;
  legCount: number;
  totalOdds: number;
  legs: AccaLeg[];
}

export interface AccaTicketArchiveFile {
  schemaVersion: string;
  dateIso: string;
  createdAt: string;
  updatedAt: string;
  tickets: AccaTicketArchiveRecord[];
}

export interface AccaTicketDraft {
  name: string;
  filters: BuilderSlipFilters;
  strategy: AccaStrategy;
  marketTier: MarketTicketTierId | null;
  legs: AccaLeg[];
}

export interface AccaArchiveWriteResult {
  added: number;
  updated: number;
  skipped: number;
  total: number;
}

export function accaTicketArchiveDir(): string {
  return (
    process.env.MATCHSLIP_ACCA_TICKET_DIR ??
    path.join(process.cwd(), 'data', 'acca-tickets')
  );
}

function fileFor(dateIso: string): string {
  return path.join(accaTicketArchiveDir(), `${dateIso}.json`);
}

export async function listAccaTicketArchiveDates(): Promise<string[]> {
  try {
    const names = await fs.readdir(accaTicketArchiveDir());
    return names
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .map((name) => name.slice(0, 10))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

export async function readAccaTicketArchive(
  dateIso: string
): Promise<AccaTicketArchiveFile | null> {
  try {
    const raw = await fs.readFile(fileFor(dateIso), 'utf8');
    const parsed = JSON.parse(raw) as AccaTicketArchiveFile;
    if (!parsed || !Array.isArray(parsed.tickets)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function configKeyFor(draft: AccaTicketDraft): string {
  return [
    draft.filters.shape,
    draft.filters.strategy,
    draft.filters.minOdds.toFixed(2),
    draft.filters.marketTier ?? 'model',
  ].join('|');
}

function legsSignature(legs: AccaLeg[]): string {
  return legs
    .map((leg) => `${leg.fixtureId}:${leg.marketId}@${leg.odds}`)
    .join(',');
}

function snapshotIdFor(dateIso: string, draft: AccaTicketDraft): string {
  const key = [
    dateIso,
    configKeyFor(draft),
    legsSignature(draft.legs),
  ].join('|');
  return `acca-${createHash('sha1').update(key).digest('hex').slice(0, 16)}`;
}

/**
 * Upsert generated builder slips into one matchday's archive file. An
 * identical slip keeps its first-seen timestamp, while a changed price or leg
 * set is kept as a separate snapshot for reference.
 */
export async function recordAccaTickets(
  dateIso: string,
  drafts: AccaTicketDraft[],
  nowMs: number = Date.now()
): Promise<AccaArchiveWriteResult> {
  const timestamp = new Date(nowMs).toISOString();
  let added = 0;
  let updated = 0;
  const skipped = drafts.filter((draft) => draft.legs.length === 0).length;
  let total = 0;

  await updateJsonAtomic<AccaTicketArchiveFile>(
    fileFor(dateIso),
    {
      schemaVersion: ACCA_TICKET_ARCHIVE_SCHEMA,
      dateIso,
      createdAt: timestamp,
      updatedAt: timestamp,
      tickets: [],
    },
    (previous) => {
      const tickets = Array.isArray(previous.tickets) ? [...previous.tickets] : [];
      for (const draft of drafts) {
        if (draft.legs.length === 0) continue;

        const snapshotId = snapshotIdFor(dateIso, draft);
        const index = tickets.findIndex((item) => item.snapshotId === snapshotId);
        const existing = index >= 0 ? tickets[index] : null;
        const record: AccaTicketArchiveRecord = {
          snapshotId,
          dateIso,
          name: draft.name,
          filters: draft.filters,
          strategy: draft.strategy,
          marketTier: draft.marketTier,
          generatedAt: existing?.generatedAt ?? timestamp,
          firstSeenAt: existing?.firstSeenAt ?? timestamp,
          updatedAt: timestamp,
          legCount: draft.legs.length,
          totalOdds: calculateTotalOdds(draft.legs),
          legs: draft.legs.map((leg) => ({ ...leg })),
        };

        if (index >= 0) {
          tickets[index] = record;
          updated++;
        } else {
          tickets.push(record);
          added++;
        }
      }
      total = tickets.length;

      return {
        schemaVersion: ACCA_TICKET_ARCHIVE_SCHEMA,
        dateIso,
        createdAt: previous.createdAt ?? timestamp,
        updatedAt: timestamp,
        tickets,
      };
    }
  );

  return { added, updated, skipped, total };
}

function eligibleFixtures(fixtures: Fixture[], nowMs: number): Fixture[] {
  return fixtures.filter(
    (fixture) =>
      fixture.status === 'Scheduled' &&
      !fixture.awaitingResult &&
      fixture.markets.length > 0 &&
      inferPriceQuality(fixture) === 'prematch' &&
      (fixture.kickoffTimestamp === undefined || fixture.kickoffTimestamp > nowMs)
  );
}

/** Every Accumulator Ticket configuration the builder controls can produce. */
export function buildAccaTicketDrafts(
  fixtures: Fixture[],
  nowMs: number = Date.now()
): AccaTicketDraft[] {
  const eligible = eligibleFixtures(fixtures, nowMs);
  if (eligible.length === 0) return [];

  const drafts: AccaTicketDraft[] = [];

  for (const strategy of TICKET_STRATEGY_OPTIONS) {
    for (const targetOdds of TICKET_TARGET_ODDS_OPTIONS) {
      const legs = guardTicket(
        buildRecommendedAcca(eligible, targetOdds, strategy.id),
        { keepAllLegs: true }
      ).legs;
      if (legs.length === 0) continue;

      const filters = builderFiltersFromControls(
        strategy.id,
        targetOdds,
        null
      );
      drafts.push({
        name: builderSlipName(filters),
        filters,
        strategy: strategy.id,
        marketTier: null,
        legs,
      });
    }
  }

  const portfolio = buildMarketTicketPortfolio(eligible, { nowMs });
  for (const shape of TICKET_SHAPES) {
    if (!shape.marketTier) continue;
    const ticket = portfolio[shape.marketTier];
    if (!ticket || ticket.legs.length === 0) continue;

    const legs = guardTicket(ticket.legs, {
      keepAllLegs: true,
      marketTier: shape.marketTier,
    }).legs;
    if (legs.length === 0) continue;

    const filters = builderFiltersFromControls(
      shape.strategy,
      shape.targetOdds,
      shape.marketTier
    );
    drafts.push({
      name: builderSlipName(filters),
      filters,
      strategy: shape.strategy,
      marketTier: shape.marketTier,
      legs,
    });
  }

  return drafts;
}

/** Build and archive every Accumulator Ticket slip for one matchday. */
export async function recordDailyAccaTickets(
  dateIso: string,
  fixtures: Fixture[],
  nowMs: number = Date.now()
): Promise<AccaArchiveWriteResult> {
  const drafts = buildAccaTicketDrafts(fixtures, nowMs);
  if (drafts.length === 0) {
    return { added: 0, updated: 0, skipped: 0, total: 0 };
  }
  return recordAccaTickets(dateIso, drafts, nowMs);
}
