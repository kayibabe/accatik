import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  brierScore,
  calibrateProbability,
  expectedValue,
  fitCalibration,
  logLoss,
  shrinkTowardBaseRate,
  type CalibrationPoint,
} from './calibration.ts';

function points(
  entries: ReadonlyArray<[probability: number, outcome: 0 | 1]>
): CalibrationPoint[] {
  return entries.map(([probability, outcome]) => ({ probability, outcome }));
}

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
