import test from 'node:test';
import assert from 'node:assert/strict';
import type { AiPerformanceSourceRow } from '../../src/types/ai.ts';
import {
  AI_EDGE_BAR,
  evaluateAiEdgeBar,
  evidenceFromSourceRow,
  type AiEdgeEvidence,
} from './aiEdgeBar.ts';

const passing: AiEdgeEvidence = {
  liveSettledPicks: AI_EDGE_BAR.minLiveSettledPicks,
  liveRoiPct: 1,
  brierModel: 0.19,
  brierFair: 0.2,
  residualAuc: 0.56,
};

test('absent evidence fails closed', () => {
  const verdict = evaluateAiEdgeBar({
    liveSettledPicks: 0,
    liveRoiPct: null,
    brierModel: null,
    brierFair: null,
    residualAuc: null,
  });

  assert.equal(verdict.passed, false);
  assert.equal(verdict.checks.length, 4);
  assert.ok(verdict.checks.every((check) => !check.passed));
});

test('every check must pass together', () => {
  assert.equal(evaluateAiEdgeBar(passing).passed, true);

  const mutations: Record<string, Partial<AiEdgeEvidence>> = {
    sample: { liveSettledPicks: AI_EDGE_BAR.minLiveSettledPicks - 1 },
    roi: { liveRoiPct: -0.1 },
    calibration: { brierModel: (passing.brierFair as number) + 0.01 },
    residual: { residualAuc: AI_EDGE_BAR.minLiveResidualAuc - 0.01 },
  };

  for (const [key, mutation] of Object.entries(mutations)) {
    const verdict = evaluateAiEdgeBar({ ...passing, ...mutation });
    assert.equal(verdict.passed, false, key);
    assert.equal(verdict.checks.find((check) => check.key === key)?.passed, false, key);
  }
});

test('a source row maps onto the live evidence, and a missing row is empty', () => {
  const row: AiPerformanceSourceRow = {
    key: 'live',
    label: 'Live snapshots',
    settled: 252,
    hitRate: 33.7,
    roiPct: -1.7,
    profitUnits: -4.33,
    brierModel: 0.2161,
    brierFair: 0.1915,
    residualAuc: 0.49,
  };

  assert.deepEqual(evidenceFromSourceRow(row), {
    liveSettledPicks: 252,
    liveRoiPct: -1.7,
    brierModel: 0.2161,
    brierFair: 0.1915,
    residualAuc: 0.49,
  });
  assert.deepEqual(evidenceFromSourceRow(undefined), {
    liveSettledPicks: 0,
    liveRoiPct: null,
    brierModel: null,
    brierFair: null,
    residualAuc: null,
  });
});
