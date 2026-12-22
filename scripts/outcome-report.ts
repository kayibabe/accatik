import 'dotenv/config';
import {
  clearDecisionLogCache,
  settleDecisionOutcomes,
  summariseDecisionOutcomes,
} from '../server/lib/frameworkDecisionLog.ts';
import {
  listArchivedSlateDates,
  readArchivedSlate,
} from '../server/lib/slateArchive.ts';

/**
 * Persisted system-pick outcomes.
 *
 * Without flags it prints the Won/Lost/Void record already stored on the
 * durable decision records. With `--settle` it first walks every archived
 * matchday and writes any outcome that is missing, which is the backfill for
 * results settled before outcomes were persisted.
 */

const settle = process.argv.includes('--settle');

if (settle) {
  const dates = await listArchivedSlateDates();
  let files = 0;
  let records = 0;
  for (const dateIso of dates) {
    const slate = await readArchivedSlate(dateIso);
    if (!slate) continue;
    const settled = await settleDecisionOutcomes([[dateIso, slate.fixtures]]);
    files += settled.files;
    records += settled.records;
    // One matchday at a time: the decision files are large and there is no
    // reason to hold every parsed file in the read cache at once.
    clearDecisionLogCache();
  }
  console.log(`Settled ${records} outcome(s) across ${files} decision file(s).`);
}

const summary = await summariseDecisionOutcomes();
console.log(
  `System picks with a stored outcome: ${summary.sampleDates} matchday(s)` +
    (summary.firstDateIso
      ? `, ${summary.firstDateIso} to ${summary.lastDateIso}`
      : '')
);
if (summary.rows.length === 0) {
  console.log('No outcomes stored yet. Run with --settle to backfill.');
} else {
  console.log(
    ['Market'.padEnd(16), 'W', 'L', 'V', 'Hit%', 'ROI'].join('  ')
  );
  for (const row of summary.rows) {
    console.log(
      [
        row.marketType.padEnd(16),
        String(row.wins).padStart(2),
        String(row.losses).padStart(2),
        String(row.voids).padStart(2),
        (row.hitRate === null ? '-' : row.hitRate.toFixed(1)).padStart(5),
        (row.roi === null ? '-' : `${row.roi.toFixed(1)}%`).padStart(6),
      ].join('  ')
    );
  }
}
