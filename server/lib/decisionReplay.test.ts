import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFixture, makeMarket } from '../../src/utils/testFactories.ts';
import {
  assessmentFromDecision,
  hydrateFromDecisionLog,
} from './decisionReplay.ts';
import {
  clearDecisionLogCache,
  writeDecisionRecords,
  type FrameworkDecisionRecord,
} from './frameworkDecisionLog.ts';

function record(
  overrides: Partial<FrameworkDecisionRecord> = {}
): FrameworkDecisionRecord {
  return {
    decisionId: '2026-11-16:f:f-1x2-h',
    schemaVersion: '1.0',
    frameworkVersion: '1.2',
    modelVersion: 'framework-v1.2-baseline',
    decidedAt: '2026-11-16T15:00:00.000Z',
    matchDateIso: '2026-11-16',
    fixtureId: 'f',
    homeTeam: 'Home FC',
    awayTeam: 'Away FC',
    competition: 'Premier League',
    country: 'England',
    marketId: 'f-1x2-h',
    selectionKey: '1X2-H',
    status: 'QUALIFIED',
    reasonCodes: [],
    confidence: 'High',
    confidenceDowngrades: [],
    flags: [],
    pModel: 0.58,
    pFair: 0.52,
    edge: 0.06,
    relativeEdge: 0.1154,
    ev: 0.131,
    pStress: 0.565,
    evStress: 0.10175,
    fairOdds: 1.9231,
    odds: 1.95,
    benchmarkBook: 'TestBook',
    executionBook: 'TestBook',
    oddsAgeSeconds: 120,
    marketComplete: true,
    model: null,
    marketContext: null,
    oddsSnapshot: {
      odds: 1.95,
      bookmaker: 'TestBook',
      capturedAt: '2026-11-16T14:58:00.000Z',
      matchDateIso: '2026-11-16',
      fixtureStatus: 'Scheduled',
    },
    staked: true,
    capReasonCodes: [],
    ...overrides,
  };
}

test('a decision record rebuilds the market assessment the card reads', () => {
  const assessment = assessmentFromDecision(record());

  assert.equal(assessment.pModel, 0.58);
  assert.equal(assessment.edge, 0.06);
  assert.equal(assessment.ev, 0.131);
  assert.equal(assessment.staked, true);
  assert.equal(assessment.value?.pModel, 0.58);
  assert.equal(assessment.value?.hardFail.length, 0);
});

test('a missing fairOdds falls back to the model break-even, not the market fair', () => {
  // fairOdds means 1 ÷ pModel everywhere (src/framework/value.ts). The old
  // fallback used 1 ÷ pFair, so the same field showed 1.72 on replay but
  // 1.92 live — two different meanings for one label.
  const assessment = assessmentFromDecision(record({ fairOdds: null }));

  assert.ok(Math.abs((assessment.value?.fairOdds ?? 0) - 1 / 0.58) < 1e-9);
  assert.ok(Math.abs((assessment.value?.fairOdds ?? 0) - 1 / 0.52) > 0.1);
});

test('finished fixtures are hydrated from the durable decision log', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decision-replay-'));
  const previous = process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR;
  process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = dir;
  clearDecisionLogCache();
  try {
    await writeDecisionRecords('2026-11-16', [record()], Date.UTC(2026, 10, 16));
    const fixture = makeFixture({
      id: 'f',
      status: 'Finished',
      markets: [makeMarket('f-1x2-h', 1.95, '1X2', 'Home FC Win')],
    });

    const [hydrated] = await hydrateFromDecisionLog(
      [fixture],
      '2026-11-16',
      Date.UTC(2026, 10, 16)
    );

    assert.equal(hydrated.markets[0].framework?.pModel, 0.58);
    assert.equal(hydrated.framework?.status, 'QUALIFIED');
    assert.equal(hydrated.framework?.counts.qualified, 1);
  } finally {
    clearDecisionLogCache();
    if (previous === undefined) delete process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR;
    else process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a recaptured price is not given stale decision numbers', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decision-replay-'));
  const previous = process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR;
  process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = dir;
  clearDecisionLogCache();
  try {
    await writeDecisionRecords('2026-11-16', [record()], Date.UTC(2026, 10, 16));
    const fixture = makeFixture({
      id: 'f',
      status: 'Finished',
      markets: [makeMarket('f-1x2-h', 2.05, '1X2', 'Home FC Win')],
    });

    const [hydrated] = await hydrateFromDecisionLog(
      [fixture],
      '2026-11-16',
      Date.UTC(2026, 10, 16)
    );

    assert.equal(hydrated.markets[0].framework, undefined);
    assert.equal(hydrated.framework, undefined);
  } finally {
    clearDecisionLogCache();
    if (previous === undefined) delete process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR;
    else process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('scheduled fixtures keep their live assessment', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'decision-replay-'));
  const previous = process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR;
  process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = dir;
  clearDecisionLogCache();
  try {
    await writeDecisionRecords('2026-11-16', [record()], Date.UTC(2026, 10, 16));
    const fixture = makeFixture({
      id: 'f',
      status: 'Scheduled',
      markets: [makeMarket('f-1x2-h', 1.95, '1X2', 'Home FC Win')],
    });

    const [hydrated] = await hydrateFromDecisionLog(
      [fixture],
      '2026-11-16',
      Date.UTC(2026, 10, 16)
    );

    assert.equal(hydrated, fixture);
  } finally {
    clearDecisionLogCache();
    if (previous === undefined) delete process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR;
    else process.env.MATCHSLIP_FRAMEWORK_DECISIONS_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
