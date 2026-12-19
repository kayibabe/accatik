/**
 * Audit: does every archived advice line resolve to the side it names?
 *
 * For each archived fixture with Double Chance advice, compare the graded
 * selection against the team name the advice actually contains, and report
 * how many settled cards change result once grading follows the words
 * instead of the captured `analystNoteMarketId`.
 *
 * Run: npx tsx scripts/note-resolution-audit.ts
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { resolveGradedSelection } from '../src/utils/analystNote.ts';
import { evaluateMarketSettlement } from '../src/utils/accaMath.ts';
import type { Fixture } from '../src/types/fixtures.ts';

const archiveDir = path.join(process.cwd(), 'data', 'slates');

interface Row {
  dateIso: string;
  fixtureId: string;
  advice: string;
  side: string | null;
  expected: string | null;
  recorded: string | null;
  recordedResult: string | null;
  parsedResult: string | null;
}

const sideOf = (id: string | undefined | null): string | null => {
  if (!id) return null;
  if (id.endsWith('-dc-1x')) return '1x';
  if (id.endsWith('-dc-x2')) return 'x2';
  if (id.endsWith('-dc-12')) return '12';
  return id.endsWith('-dc-1x') ? '1x' : `other:${id.split('-').slice(1).join('-')}`;
};

async function main() {
  const names = (await fs.readdir(archiveDir)).filter((n) =>
    /^\d{4}-\d{2}-\d{2}\.json$/.test(n)
  );
  const rows: Row[] = [];
  const other: Row[] = [];

  for (const name of names) {
    const raw = JSON.parse(
      await fs.readFile(path.join(archiveDir, name), 'utf8')
    ) as { fixtures: Fixture[] };
    for (const fixture of raw.fixtures) {
      const advice = fixture.modelAdvice?.trim();
      if (!advice || !/double chance/i.test(advice)) continue;

      const selection = resolveGradedSelection(fixture, advice);
      const side = sideOf(selection?.id);
      if (side && !side.startsWith('other:')) {
        // side resolved as double chance — fine
      } else {
        other.push({
          dateIso: name.slice(0, 10),
          fixtureId: fixture.id,
          advice,
          side,
          expected: null,
          recorded: fixture.analystNoteMarketId ?? null,
          recordedResult: null,
          parsedResult: null,
        });
        continue;
      }

      const lower = advice.toLowerCase();
      const home = fixture.homeTeam.toLowerCase();
      const away = fixture.awayTeam.toLowerCase();
      const namesHome = home.length > 2 && lower.includes(home);
      const namesAway = away.length > 2 && lower.includes(away);
      const expected = namesHome && namesAway ? '12' : namesAway ? 'x2' : namesHome ? '1x' : null;

      const settled = fixture.status === 'Finished' && fixture.score;
      const recordedSelection = fixture.analystNoteMarketId
        ? {
            id: fixture.analystNoteMarketId,
            label: selection?.label ?? '',
            marketType: selection?.marketType ?? 'Double Chance',
          }
        : null;
      rows.push({
        dateIso: name.slice(0, 10),
        fixtureId: fixture.id,
        advice,
        side,
        expected,
        recorded: fixture.analystNoteMarketId ?? null,
        recordedResult:
          settled && recordedSelection
            ? evaluateMarketSettlement(fixture, recordedSelection)
            : null,
        parsedResult:
          settled && selection ? evaluateMarketSettlement(fixture, selection) : null,
      });
    }
  }

  const mismatches = rows.filter((r) => r.expected && r.side !== r.expected);
  const unidentified = rows.filter((r) => !r.expected);
  const changed = rows.filter(
    (r) => r.recordedResult && r.parsedResult && r.recordedResult !== r.parsedResult
  );
  const recordedWrongSide = rows.filter(
    (r) => r.expected && r.recorded && sideOf(r.recorded) !== r.expected
  );

  // Snapshot note refs were captured through the same recorded link, so they
  // can carry the same wrong side.
  let snapshotNotes = 0;
  let snapshotWrong = 0;
  let snapshotDrift = 0;
  let snapshotWithoutRecord = 0;
  const snapshotSamples: string[] = [];
  for (const name of names) {
    const raw = JSON.parse(
      await fs.readFile(path.join(archiveDir, name), 'utf8')
    ) as { fixtures: Fixture[] };
    for (const fixture of raw.fixtures) {
      const advice = fixture.modelAdvice?.trim();
      if (!advice || !/double chance/i.test(advice)) continue;
      const selection = resolveGradedSelection(fixture, advice);
      const expected = sideOf(selection?.id);
      for (const snapshot of fixture.featuredPickSnapshots ?? []) {
        if (!snapshot.note) continue;
        snapshotNotes += 1;
        if (!fixture.analystNoteMarketId) snapshotWithoutRecord += 1;
        else if (snapshot.note.marketId !== fixture.analystNoteMarketId)
          snapshotDrift += 1;
        if (sideOf(snapshot.note.marketId) !== expected) {
          snapshotWrong += 1;
          if (snapshotSamples.length < 10) {
            snapshotSamples.push(
              `    ${name.slice(0, 10)} ${fixture.id} ${snapshot.strategy} "${advice}" : ${snapshot.note.marketId} -> ${selection?.id}`
            );
          }
        }
      }
    }
  }

  console.log(`Double Chance advice rows: ${rows.length}`);
  console.log(`  resolved side disagrees with the team named: ${mismatches.length}`);
  for (const row of mismatches.slice(0, 20)) {
    console.log(`    ${row.dateIso} ${row.fixtureId} "${row.advice}" -> ${row.side}, expected ${row.expected}`);
  }
  console.log(`  neither team name present (fallback path): ${unidentified.length}`);
  for (const row of unidentified.slice(0, 20)) {
    console.log(`    ${row.dateIso} ${row.fixtureId} "${row.advice}" -> ${row.side}`);
  }
  console.log(`  capture recorded the wrong side: ${recordedWrongSide.length}`);
  console.log(`  settled cards whose result changes after the fix: ${changed.length}`);
  for (const row of changed.slice(0, 30)) {
    console.log(
      `    ${row.dateIso} ${row.fixtureId} "${row.advice}" : ${row.recordedResult} -> ${row.parsedResult}`
    );
  }
  console.log(`  resolved to a non-DC market: ${other.length}`);
  for (const row of other.slice(0, 20)) {
    console.log(`    ${row.dateIso} ${row.fixtureId} "${row.advice}" -> ${row.side}`);
  }
  console.log(
    `  snapshot note refs on DC advice: ${snapshotNotes}, pointing at the wrong side: ${snapshotWrong}` +
      ` (no recorded link: ${snapshotWithoutRecord}, drifted from it: ${snapshotDrift})`
  );
  for (const sample of snapshotSamples) console.log(sample);
}

void main();
