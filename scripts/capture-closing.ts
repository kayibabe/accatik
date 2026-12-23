import 'dotenv/config';
import type { Fixture } from '../src/types/fixtures.ts';
import {
  fetchApiFootball,
  getApiFootballLimits,
  resolveApiFootballKey,
  type RawApiOddsItem,
} from '../server/lib/apiFootball.ts';
import { buildMarketsFromOdds } from '../server/lib/markets.ts';
import {
  listArchivedSlateDates,
  readArchivedSlate,
} from '../server/lib/slateArchive.ts';
import {
  readLedger,
  recordClosingQuotes,
  type ObservedClosingQuote,
} from '../server/lib/ticketLedger.ts';

/**
 * Pre-kickoff closing capture.
 *
 * The settlement sweep can only record a close from whatever the archive last
 * held, and a matchday nobody re-captured can be hours stale. This job looks at
 * the open ledger tickets whose fixtures kick off inside the window, asks the
 * odds feed for their current prices, and writes the observed quote onto the
 * legs. Closing quotes are a ledger observation, so the frozen archive is not
 * touched.
 *
 * Run it every 15-30 minutes around kickoff times (Task Scheduler, cron, or the
 * app's own automation). It is quota-aware and bounded:
 *
 *   npm run closing:capture
 *   npm run closing:capture -- --window 90 --max 40
 *   npm run closing:capture -- --dry
 */

const args = process.argv.slice(2);
function flagValue(flag: string, fallback: number): number {
  const index = args.indexOf(flag);
  if (index < 0) return fallback;
  const value = Number(args[index + 1]);
  return Number.isFinite(value) ? value : fallback;
}

const WINDOW_MINUTES = flagValue('--window', 90);
const MAX_FIXTURES = flagValue('--max', 40);
const MIN_QUOTA_RESERVE = 20;
const DRY = args.includes('--dry');
const OPEN_STATUSES = new Set(['Pending', 'Live']);

async function archiveFixtures(ids: Set<string>): Promise<Map<string, Fixture>> {
  const fixtures = new Map<string, Fixture>();
  for (const dateIso of await listArchivedSlateDates()) {
    if (fixtures.size >= ids.size) break;
    const slate = await readArchivedSlate(dateIso);
    if (!slate) continue;
    for (const fixture of slate.fixtures) {
      if (!ids.has(fixture.id) || fixtures.has(fixture.id)) continue;
      fixtures.set(fixture.id, fixture);
    }
  }
  return fixtures;
}

function quotaRemaining(): number | null {
  const limits = getApiFootballLimits();
  return limits?.requestsRemaining ?? null;
}

async function main(): Promise<void> {
  if (!resolveApiFootballKey()) {
    console.log('API_FOOTBALL_KEY is not configured; nothing to capture.');
    return;
  }

  const ledger = await readLedger();
  const openMarketsByFixture = new Map<string, Set<string>>();
  for (const ticket of ledger.tickets) {
    if (!OPEN_STATUSES.has(ticket.status)) continue;
    for (const leg of ticket.legs) {
      const set = openMarketsByFixture.get(leg.fixtureId) ?? new Set<string>();
      set.add(leg.marketId);
      openMarketsByFixture.set(leg.fixtureId, set);
    }
  }
  if (openMarketsByFixture.size === 0) {
    console.log('No open ticket legs; nothing to capture.');
    return;
  }

  const fixtures = await archiveFixtures(new Set(openMarketsByFixture.keys()));
  const nowMs = Date.now();
  const windowMs = WINDOW_MINUTES * 60 * 1000;
  const candidates = [...fixtures.values()]
    .filter(
      (fixture) =>
        fixture.status === 'Scheduled' &&
        !fixture.awaitingResult &&
        typeof fixture.kickoffTimestamp === 'number' &&
        fixture.kickoffTimestamp > nowMs &&
        fixture.kickoffTimestamp - nowMs <= windowMs &&
        fixture.markets.length > 0
    )
    .sort((a, b) => (a.kickoffTimestamp ?? 0) - (b.kickoffTimestamp ?? 0))
    .slice(0, MAX_FIXTURES);

  if (candidates.length === 0) {
    console.log(
      `No open ticket fixtures kick off in the next ${WINDOW_MINUTES} minutes.`
    );
    return;
  }

  const capturedAt = new Date(nowMs).toISOString();
  const quotes: ObservedClosingQuote[] = [];
  let requested = 0;

  for (const fixture of candidates) {
    const remaining = quotaRemaining();
    if (remaining !== null && remaining <= MIN_QUOTA_RESERVE) {
      console.log(
        `Stopping: ${remaining} API request(s) left, reserve is ${MIN_QUOTA_RESERVE}.`
      );
      break;
    }

    const response = await fetchApiFootball<RawApiOddsItem>('/odds', {
      fixture: fixture.id,
    }).catch(() => null);
    requested += 1;
    const item = response?.response?.[0];
    if (!item) continue;

    const { allMarkets } = buildMarketsFromOdds(
      fixture.id,
      fixture.homeTeam,
      fixture.awayTeam,
      item
    );
    const wanted = openMarketsByFixture.get(fixture.id) ?? new Set<string>();
    for (const market of allMarkets) {
      if (!wanted.has(market.id) || !(market.odds > 1)) continue;
      quotes.push({
        fixtureId: fixture.id,
        marketId: market.id,
        closingOdds: market.odds,
        closingPricedAt: capturedAt,
      });
    }
  }

  console.log(
    `Checked ${candidates.length} fixture(s) in the next ${WINDOW_MINUTES} min · ` +
      `${requested} odds request(s) · ${quotes.length} closing quote(s) matched.`
  );
  if (DRY) {
    for (const quote of quotes.slice(0, 20)) {
      console.log(
        `  ${quote.fixtureId} ${quote.marketId} @ ${quote.closingOdds}`
      );
    }
    console.log('Dry run: ledger unchanged.');
    return;
  }

  const updated = await recordClosingQuotes(quotes);
  console.log(`Updated ${updated} ledger ticket(s) with a fresher close.`);
}

main().catch((error) => {
  console.error('closing capture failed', error);
  process.exitCode = 1;
});
