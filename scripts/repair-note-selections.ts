/**
 * Repairs archived note selections captured by the old Double Chance parser.
 *
 * The advice wording names a side ("Double chance : draw or Riga"), but the
 * capture recorded `-dc-1x` for every Double Chance line, so the stored
 * `analystNoteMarketId` and the snapshot note refs pointed at 1X even when the
 * words named X2. Grading now reads the words, but the price/band paths and
 * the pick-record analytics still trust the stored link — this brings the
 * stored data in line with the advice it was captured with.
 *
 * Only links whose own words say something different are touched, and a
 * snapshot ref is rebuilt only when it equals the stored link (or the stored
 * link is missing), so a ref captured from advice that has since changed is
 * left alone. Where the words resolve to no priced market at all, the old
 * parser's link and refs are cleared: a capture with the fixed parser would
 * have written nothing there.
 *
 * Run: npx tsx scripts/repair-note-selections.ts          (dry run)
 *      npx tsx scripts/repair-note-selections.ts --apply  (write)
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { resolveAnalystNoteMarket, resolveGradedSelection } from '../src/utils/analystNote.ts';
import { resolveMarketSelection } from '../src/utils/marketSelection.ts';
import { writeJsonAtomic } from '../server/lib/atomicWrite.ts';
import type { Fixture, MarketOption } from '../src/types/fixtures.ts';

const archiveDir =
  process.env.MATCHSLIP_ARCHIVE_DIR ?? path.join(process.cwd(), 'data', 'slates');
const apply = process.argv.includes('--apply');

interface FeaturedPickRefLike {
  marketId: string;
  selectionKey: string;
  label: string;
  marketType: string;
  odds: number;
  fairProbability?: number;
  bookmaker?: string;
}

function refFor(fixture: Fixture, market: MarketOption): FeaturedPickRefLike {
  const selection = resolveMarketSelection(market, fixture);
  return {
    marketId: market.id,
    selectionKey: selection.key,
    label: selection.label,
    marketType: selection.marketType,
    odds: market.odds,
    fairProbability: market.fairProbability,
    bookmaker: market.bookmaker,
  };
}

async function main() {
  const names = (await fs.readdir(archiveDir)).filter((n) =>
    /^\d{4}-\d{2}-\d{2}\.json$/.test(n)
  );

  let filesTouched = 0;
  let linksFixed = 0;
  let linksFilled = 0;
  let linksReplaced = 0;
  let linksCleared = 0;
  let refsFixed = 0;
  let refsNulled = 0;
  const replacements: string[] = [];

  for (const name of names) {
    const file = path.join(archiveDir, name);
    const slate = JSON.parse(await fs.readFile(file, 'utf8')) as {
      fixtures: Fixture[];
    };
    let dirty = false;

    for (const fixture of slate.fixtures) {
      const advice = fixture.modelAdvice?.trim();
      if (!advice) continue;

      const previous = fixture.analystNoteMarketId;
      const market = resolveAnalystNoteMarket(fixture, advice, {
        preferRecorded: false,
      });
      if (!market) {
        // The words resolve to no priced market: either they name no single
        // bet, or the side they name was never priced. A capture with the
        // fixed parser would have written no link and no ref (see
        // `server/api.ts`, which stores `resolveAnalystNoteMarket()?.id`), so
        // anything still stored here is the old parser's answer — a link or
        // ref that settles the note as a selection the advice never named.
        const graded = resolveGradedSelection(fixture, advice);
        if (previous !== undefined) {
          linksCleared += 1;
          dirty = true;
          delete fixture.analystNoteMarketId;
        }
        for (const snapshot of fixture.featuredPickSnapshots ?? []) {
          const note = snapshot.note as FeaturedPickRefLike | null | undefined;
          if (!note || !graded || note.marketId === graded.id) continue;
          snapshot.note = null;
          refsNulled += 1;
          dirty = true;
        }
        continue;
      }
      if (market.id === previous) continue;

      linksFixed += 1;
      dirty = true;
      if (previous === undefined) linksFilled += 1;
      else {
        linksReplaced += 1;
        if (replacements.length < 25) {
          replacements.push(
            `  ${name.slice(0, 10)} ${fixture.id} "${advice}": ${previous} -> ${market.id}`
          );
        }
      }
      fixture.analystNoteMarketId = market.id;

      // Snapshot note refs captured through the link being repaired.
      for (const snapshot of fixture.featuredPickSnapshots ?? []) {
        const note = snapshot.note as FeaturedPickRefLike | null | undefined;
        if (!note || note.marketId === market.id) continue;
        const fromStoredLink = previous !== undefined && note.marketId === previous;
        const noStoredLink = previous === undefined;
        if (!fromStoredLink && !noStoredLink) continue;
        snapshot.note = refFor(fixture, market) as typeof snapshot.note;
        refsFixed += 1;
      }
    }

    if (dirty) {
      filesTouched += 1;
      if (apply) await writeJsonAtomic(file, slate);
    }
  }

  console.log(
    `${apply ? 'Applied' : 'Dry run (pass --apply to write)'} over ${names.length} archived slates`
  );
  console.log(`  files changed: ${filesTouched}`);
  console.log(
    `  analystNoteMarketId repaired: ${linksFixed} (filled ${linksFilled}, replaced ${linksReplaced})`
  );
  console.log(
    `  snapshot note refs repaired: ${refsFixed}, nulled (named side never priced): ${refsNulled}`
  );
  console.log(
    `  stored links cleared (the words resolve to no priced market): ${linksCleared}`
  );
  for (const sample of replacements) console.log(sample);
}

void main();
