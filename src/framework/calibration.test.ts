import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  blendLogit,
  brierScore,
  calibratePlattProbability,
  calibrateProbability,
  expectedValue,
  fitCalibration,
  fitPlattCalibration,
  logLoss,
  shrinkTowardBaseRate,
  type CalibrationPoint,
} from './calibration.ts';

function points(
  entries: ReadonlyArray<[probability: number, outcome: 0 | 1]>
): CalibrationPoint[] {
  return entries.map(([probability, outcome]) => ({ probability, outcome }));
}

test('blendLogit is the market at alpha 0 and the model at alpha 1', () => {
  assert.ok(Math.abs(blendLogit(0.8, 0.5, 0) - 0.5) < 1e-9);
  assert.ok(Math.abs(blendLogit(0.8, 0.5, 1) - 0.8) < 1e-9);
  const quarter = blendLogit(0.8, 0.5, 0.25);
  const half = blendLogit(0.8, 0.5, 0.5);
  assert.ok(0.5 < quarter && quarter < half && half < 0.8);
  // Out-of-range alpha is clamped, never extrapolated.
  assert.ok(Math.abs(blendLogit(0.8, 0.5, -3) - 0.5) < 1e-9);
  assert.ok(Math.abs(blendLogit(0.8, 0.5, 7) - 0.8) < 1e-9);
  // Extreme inputs still return a probability strictly inside (0, 1).
  const extreme = blendLogit(1, 0, 1);
  assert.ok(extreme > 0 && extreme < 1);
});

test('fitCalibration returns null below two points', () => {
  assert.equal(fitCalibration([]), null);
  assert.equal(fitCalibration(points([[0.8, 1]])), null);
});

test('fitCalibration recovers a perfectly calibrated model', () => {
  // Outcomes occur exactly at the stated probability across the sample.
  const sample = points([
    [0.2, 0],
    [0.2, 0],
    [0.2, 1],
    [0.4, 0],
    [0.4, 1],
    [0.6, 1],
    [0.8, 1],
    [0.8, 1],
  ]);
  const fit = fitCalibration(sample);
  assert.ok(fit);
  assert.equal(fit.n, 8);
  // The OLS slope of a binary outcome on probability is not exactly 1 on a
  // finite sample, but it should be clearly positive and not pathological.
  assert.ok(fit.slope > 0.5 && fit.slope < 1.5);
  assert.ok(fit.brierSkill !== null);
});

test('fitCalibration detects an overconfident model', () => {
  // The model says 0.9 but only 70% win; says 0.7 but only 50% win.
  const sample = points([
    [0.9, 1],
    [0.9, 1],
    [0.9, 1],
    [0.9, 1],
    [0.9, 1],
    [0.9, 1],
    [0.9, 1],
    [0.9, 0],
    [0.9, 0],
    [0.9, 0],
    [0.7, 1],
    [0.7, 1],
    [0.7, 1],
    [0.7, 1],
    [0.7, 1],
    [0.7, 0],
    [0.7, 0],
    [0.7, 0],
    [0.7, 0],
    [0.7, 0],
  ]);
  const fit = fitCalibration(sample);
  assert.ok(fit);
  const calibrated = calibrateProbability(0.9, fit);
  assert.ok(calibrated < 0.9, `expected shrink below 0.9, got ${calibrated}`);
  assert.ok(calibrated > fit.baseRate);
});

test('fitCalibration with constant probability collapses to the base rate', () => {
  const fit = fitCalibration(
    points([
      [0.5, 1],
      [0.5, 0],
      [0.5, 1],
      [0.5, 0],
    ])
  );
  assert.ok(fit);
  assert.equal(fit.slope, 0);
  assert.equal(fit.baseRate, 0.5);
  assert.equal(calibrateProbability(0.99, fit), 0.5);
});

test('Platt calibration shrinks an overconfident model and stays monotonic', () => {
  const sample = points([
    ...Array.from({ length: 60 }, () => [0.9, 1] as [number, 0 | 1]),
    ...Array.from({ length: 40 }, () => [0.9, 0] as [number, 0 | 1]),
    ...Array.from({ length: 30 }, () => [0.7, 1] as [number, 0 | 1]),
    ...Array.from({ length: 70 }, () => [0.7, 0] as [number, 0 | 1]),
  ]);
  const fit = fitPlattCalibration(sample);
  assert.ok(fit);
  assert.equal(fit.n, 200);
  assert.ok(fit.slope >= 0 && fit.slope < 1, `unexpected slope ${fit.slope}`);
  assert.ok(calibratePlattProbability(0.9, fit) < 0.9);
  assert.ok(calibratePlattProbability(0.7, fit) < 0.7);
  assert.ok(
    calibratePlattProbability(0.9, fit) > calibratePlattProbability(0.7, fit)
  );
});

test('Platt calibration handles constant and perfectly separated samples', () => {
  const constant = fitPlattCalibration(
    points([
      [0.5, 1],
      [0.5, 0],
      [0.5, 1],
      [0.5, 0],
    ])
  );
  assert.ok(constant);
  assert.equal(constant.slope, 0);
  assert.ok(Math.abs(calibratePlattProbability(0.99, constant) - 0.5) < 1e-6);

  const separated = fitPlattCalibration(
    points([
      [0.1, 0],
      [0.2, 0],
      [0.8, 1],
      [0.9, 1],
    ])
  );
  assert.ok(separated);
  assert.ok(Number.isFinite(separated.slope));
  assert.ok(Number.isFinite(separated.intercept));
  assert.ok(calibratePlattProbability(0.1, separated) < 0.1);
  assert.ok(calibratePlattProbability(0.9, separated) > 0.9);
});

test('Platt calibration rejects insufficient evidence', () => {
  assert.equal(fitPlattCalibration([]), null);
  assert.equal(fitPlattCalibration(points([[0.8, 1]])), null);
});

test('brierScore and logLoss report the expected values', () => {
  const sample = points([
    [1, 1],
    [0, 0],
  ]);
  assert.equal(brierScore(sample), 0);
  assert.ok((logLoss(sample) ?? 1) < 1e-5);
  assert.equal(brierScore([]), null);
});

test('calibrateProbability clips outside [0, 1]', () => {
  const fit = fitCalibration(
    points([
      [0.2, 0],
      [0.8, 1],
    ])
  );
  assert.ok(fit);
  const low = calibrateProbability(-5, fit);
  const high = calibrateProbability(5, fit);
  assert.ok(low > 0 && low < 1);
  assert.ok(high > 0 && high < 1);
});

test('shrinkTowardBaseRate honours the factor and its bounds', () => {
  assert.equal(shrinkTowardBaseRate(0.9, 0.5, 0), 0.5);
  assert.equal(shrinkTowardBaseRate(0.9, 0.5, 1), 0.9);
  assert.equal(shrinkTowardBaseRate(0.9, 0.5, 0.5), 0.7);
  assert.equal(shrinkTowardBaseRate(0.9, 0.5, 5), 0.9);
});

test('expectedValue is the break-even condition at fair odds', () => {
  assert.ok(Math.abs(expectedValue(0.5, 2) - 0) < 1e-12);
  assert.ok(expectedValue(0.6, 2) > 0);
  assert.ok(expectedValue(0.4, 2) < 0);
});
