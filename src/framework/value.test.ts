import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clipProbability,
  combinedEv,
  devig,
  evaluateValue,
  fairFromOneSide,
} from './value.ts';

const close = (a: number, b: number, tolerance = 1e-9): boolean =>
  Math.abs(a - b) <= tolerance;

test('proportional de-vig returns a complete distribution', () => {
  const fair = devig({ home: 2, draw: 3.5, away: 4 });
  const total = Object.values(fair).reduce((sum, value) => sum + value, 0);
  assert.ok(close(total, 1));
  assert.ok(fair.home > fair.draw && fair.draw > fair.away);
});

test('de-vig rejects incomplete or invalid markets', () => {
  assert.throws(() => devig({ home: 2 }));
  assert.throws(() => devig({ home: 1, draw: 3 }));
  assert.throws(() => devig({ home: 2, draw: 0 }));
});

test('one-sided fair probability is the proportional approximation', () => {
  assert.ok(close(fairFromOneSide(2, 0.05), 0.5 / 1.05));
  assert.throws(() => fairFromOneSide(1, 0.05));
});

test('probabilities are clipped away from zero and one', () => {
  assert.equal(clipProbability(0, 0.005), 0.005);
  assert.equal(clipProbability(1, 0.005), 0.995);
  assert.equal(clipProbability(0.4, 0.005), 0.4);
});

test('FX-V03: a +4.8 pp edge is rejected by the edge gate', () => {
  const value = evaluateValue({
    pModel: 0.7,
    pFair: 0.652,
    odds: 1.5,
    // Full model credit: this pins the engine's gate math, not the default
    // market-base-rate blend (covered by the λ tests below).
    config: { modelBlendLambda: 1 },
  });
  assert.ok(close(value.edge, 0.048));
  assert.deepEqual(value.hardFail, ['EDGE_BELOW_MIN']);
  assert.ok(value.ev > 0);
  assert.ok(value.evStress > 0);
});

test('FX-V02: a price below 1.30 is rejected by the odds floor', () => {
  const value = evaluateValue({
    pModel: 0.85,
    pFair: 0.65,
    odds: 1.29,
    config: { modelBlendLambda: 1 },
  });
  assert.ok(value.hardFail.includes('ODDS_BELOW_MIN'));
  assert.ok(value.ev > 0);
  assert.ok(value.evStress > 0);
});

test('a model zero cannot manufacture an edge', () => {
  const value = evaluateValue({ pModel: 0, pFair: 0.045, odds: 4.5 });
  assert.equal(value.pModel, 0.005);
  assert.ok(value.edge < 0);
  assert.ok(value.hardFail.includes('EDGE_BELOW_MIN'));
});

test('stress EV shrinks the used probability a quarter of the way to the market', () => {
  const value = evaluateValue({
    pModel: 0.8,
    pFair: 0.6,
    odds: 1.6,
    config: { modelBlendLambda: 1 },
  });
  assert.ok(close(value.pStress, 0.75));
  assert.ok(close(value.evStress, 0.75 * 1.6 - 1));
  assert.ok(value.evStress < value.ev);
});

test('an edge above the outlier threshold is flagged', () => {
  const value = evaluateValue({
    pModel: 0.9,
    pFair: 0.4,
    odds: 2,
    config: { modelBlendLambda: 1 },
  });
  assert.ok(value.edge > 0.35);
  assert.equal(value.outlier, true);
  assert.deepEqual(value.hardFail, []);
});

test('by default a genuine model edge over the market can clear the gates', () => {
  const value = evaluateValue({ pModel: 0.72, pFair: 0.652, odds: 1.5 });
  assert.ok(close(value.pUsed, 0.72));
  assert.ok(close(value.edge, 0.068), 'disagreement stays visible');
  assert.ok(close(value.edgeUsed, 0.068));
  assert.ok(close(value.fairOdds, 1 / 0.72), 'break-even stays the model price');
  assert.ok(value.ev > 0);
  assert.ok(value.evStress > 0);
  assert.deepEqual(value.hardFail, []);
  assert.equal(value.outlier, false);
});

test('the book-only blend qualifies nothing and is kept for audits', () => {
  const value = evaluateValue({
    pModel: 0.72,
    pFair: 0.652,
    odds: 1.5,
    config: { modelBlendLambda: 0 },
  });
  assert.ok(close(value.pUsed, 0.652));
  assert.ok(close(value.edge, 0.068), 'the raw disagreement stays visible');
  assert.ok(value.ev < 0);
  assert.ok(value.hardFail.includes('EDGE_BELOW_MIN'));
  assert.ok(value.hardFail.includes('NON_POSITIVE_EV'));
});

test('the default outlier threshold holds model-market gaps above 10 pp', () => {
  const wide = evaluateValue({ pModel: 0.72, pFair: 0.6, odds: 1.6 });
  assert.ok(close(wide.edge, 0.12));
  assert.equal(wide.outlier, true, 'a 12 pp gap is a model alarm');

  const narrow = evaluateValue({ pModel: 0.66, pFair: 0.6, odds: 1.6 });
  assert.ok(close(narrow.edge, 0.06));
  assert.equal(narrow.outlier, false, 'a 6 pp gap stays unflagged');
});

test('the blend credits the model only by lambda', () => {
  const value = evaluateValue({
    pModel: 0.72,
    pFair: 0.6,
    odds: 1.6,
    config: { modelBlendLambda: 0.5 },
  });
  assert.ok(close(value.pUsed, 0.66));
  assert.ok(close(value.edgeUsed, 0.06));
  assert.ok(close(value.ev, 0.66 * 1.6 - 1));
  assert.deepEqual(value.hardFail, []);
});

test('the blend uses calibrated probability without rewriting raw model diagnostics', () => {
  const value = evaluateValue({
    pModel: 0.9,
    pModelCalibrated: 0.65,
    pFair: 0.6,
    odds: 1.6,
    config: { modelBlendLambda: 0.5 },
  });
  assert.ok(close(value.pUsed, 0.625));
  assert.equal(value.pModel, 0.9);
  assert.equal(value.pModelCalibrated, 0.65);
  assert.ok(close(value.edge, 0.3), 'raw model-market disagreement stays visible');
  assert.equal(value.outlier, true, 'outlier detection still uses the raw model');

  const bookOnly = evaluateValue({
    pModel: 0.9,
    pModelCalibrated: 0.65,
    pFair: 0.6,
    odds: 1.6,
    config: { modelBlendLambda: 0 },
  });
  assert.ok(close(bookOnly.pUsed, 0.6), 'λ=0 remains book-only');
});

test('relative edge and fair odds are reported alongside the point edge', () => {
  const value = evaluateValue({ pModel: 0.6, pFair: 0.4, odds: 1.8 });
  assert.ok(close(value.relativeEdge, 0.5));
  assert.ok(close(value.fairOdds, 1 / 0.6));
});

test('combined accumulator EV multiplies leg probabilities and prices', () => {
  const metrics = combinedEv([
    { pModel: 0.6, pStress: 0.55, odds: 1.8 },
    { pModel: 0.5, pStress: 0.45, odds: 2.1 },
  ]);
  assert.ok(close(metrics.p, 0.3));
  assert.ok(close(metrics.odds, 3.78));
  assert.ok(close(metrics.ev, 0.3 * 3.78 - 1));
  assert.ok(metrics.evStress < metrics.ev);
});
