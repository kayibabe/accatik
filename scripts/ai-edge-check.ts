import 'dotenv/config';
import { AI_MODEL_VERSION } from '../server/lib/aiBriefing.ts';
import { evaluateAiEdgeBar, evidenceFromSourceRow } from '../server/lib/aiEdgeBar.ts';
import { computeAiPerformance } from '../server/lib/aiPerformance.ts';

/**
 * Written pass/fail bar for ever claiming the AI Desk has an edge.
 *
 *   npm run ai:edge          audit the current model version
 *   npm run ai:edge -- --all audit every archived version
 *
 * Only live snapshots count; replayed snapshots are in-sample by construction.
 * The bar and its rationale live in `server/lib/aiEdgeBar.ts`.
 */
const allVersions = process.argv.includes('--all');

async function main(): Promise<void> {
  const modelVersion = allVersions ? undefined : AI_MODEL_VERSION;
  const report = await computeAiPerformance({ modelVersion });
  const live = report.bySource.find((row) => row.key === 'live');
  const verdict = evaluateAiEdgeBar(evidenceFromSourceRow(live));

  console.log(
    `[ai-edge] model ${modelVersion ?? 'all versions'} · ` +
      `${live?.settled ?? 0} live settled picks · ${live?.label ?? 'no live row'}`
  );
  console.table(
    verdict.checks.map((check) => ({
      Check: check.label,
      Value: check.value,
      Target: check.target,
      Result: check.passed ? 'PASS' : 'FAIL',
    }))
  );

  if (verdict.passed) {
    console.log('[ai-edge] EDGE BAR MET. Edge language may be revisited for this model version.');
  } else {
    console.log(
      '[ai-edge] EDGE NOT ESTABLISHED. The desk stays analysis and slip construction only.'
    );
    if (!allVersions && (live?.settled ?? 0) === 0) {
      console.log(
        '[ai-edge] No live snapshots for this model version yet; run with --all to inspect older versions.'
      );
    }
  }
}

main().catch((error) => {
  console.error('[ai-edge] failed', error);
  process.exitCode = 1;
});
