import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decimalToAmerican,
  decimalToFractional,
  formatOddsValue,
  isOddsFormat,
} from './oddsFormat.ts';

test('decimal odds format as expected', () => {
  assert.equal(formatOddsValue(1.95, 'decimal'), '1.95');
  assert.equal(formatOddsValue(2, 'decimal', 1), '2.0');
  assert.equal(formatOddsValue(null, 'decimal'), '—');
});

test('fractional odds use common reduced fractions', () => {
  assert.equal(decimalToFractional(2), '1/1');
  assert.equal(decimalToFractional(2.5), '3/2');
  assert.equal(decimalToFractional(2.1), '11/10');
  assert.equal(decimalToFractional(1.5), '1/2');
  assert.equal(decimalToFractional(1.95), '19/20');
  assert.equal(formatOddsValue(Number.NaN, 'fractional'), '—');
});

test('american odds follow the moneyline sign convention', () => {
  assert.equal(decimalToAmerican(2), '+100');
  assert.equal(decimalToAmerican(2.5), '+150');
  assert.equal(decimalToAmerican(1.5), '-200');
  assert.equal(decimalToAmerican(1.95), '-105');
  assert.equal(formatOddsValue(1, 'american'), '—');
});

test('odds format guard accepts only known formats', () => {
  assert.equal(isOddsFormat('fractional'), true);
  assert.equal(isOddsFormat('hongkong'), false);
  assert.equal(isOddsFormat(null), false);
});
