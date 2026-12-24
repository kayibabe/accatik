import test from 'node:test';
import assert from 'node:assert/strict';
import {
  builderFiltersFromControls,
  builderSlipName,
} from './builderSlipNaming.ts';

test('a custom builder slip names its strategy and min odds', () => {
  const filters = builderFiltersFromControls('probability', 3.5, null);
  assert.deepEqual(filters, {
    shape: 'custom',
    strategy: 'probability',
    minOdds: 3.5,
    marketTier: null,
  });
  assert.equal(
    builderSlipName(filters),
    'Slate · Custom · Most Likely · 3.50+'
  );
});

test('matched builder presets use their own shape label', () => {
  const safe = builderFiltersFromControls('favorites', 3.5, null);
  assert.equal(safe.shape, 'safe');
  assert.equal(builderSlipName(safe), 'Slate · Safe · 3.50+');

  const value = builderFiltersFromControls('goals', 10, null);
  assert.equal(value.shape, 'value');
  assert.equal(
    builderSlipName(value),
    'Slate · Value · 10.00+ (lottery)'
  );

  const market = builderFiltersFromControls(
    'probability',
    3,
    'balanced'
  );
  assert.equal(market.shape, 'market-balanced');
  assert.equal(
    builderSlipName(market),
    'Slate · Market Balanced · 3 legs'
  );
});
