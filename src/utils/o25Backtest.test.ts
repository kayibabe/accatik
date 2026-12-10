import test from 'node:test';
import assert from 'node:assert/strict';
import type { O25ScanRow } from '../types/o25.ts';
import type { SettlementStatus } from '../types/fixtures.ts';
import { summariseO25Backtest } from './o25Backtest.ts';

function row(
  odds: number,
  selectionResult: SettlementStatus,
  priceQuality: string = 'prematch'
): O25ScanRow {
  return {
    dateIso: '2026-01-01',
    fixtureId: `${odds}-${selectionResult}`,
    match: 'Home vs Away',
    competition: 'Test League',
    country: 'Test',
    kickoff: '15:00 CAT',
    odds,
    bookmaker: 'Test Book',
    pModel: 0.9,
    pFair: null,
    edge: null,
    ev: null,
    evStress: null,
    fairOdds: null,
    modelXgHome: null,
    modelXgAway: null,
    confidence: 'Test',
    status: 'REJECTED',
    reasonCodes: [],
    flags: [],
    oddsAgeSeconds: null,
    priceQuality,
    matchStatus: 'Finished',
    matchResult: '2-1',
    selectionResult,
  };
}

test('settles flat one-unit stakes and excludes pendings from ROI', () => {
  const result = summariseO25Backtest([
    row(2, 'Win'),
    row(1.5, 'Lost'),
    row(3, 'Win'),
    row(4, 'Pending'),
  ]);

  assert.equal(result.picks, 4);
  assert.equal(result.settled, 3);
  assert.equal(result.wins, 2);
  assert.equal(result.losses, 1);
  assert.equal(result.pending, 1);
  assert.equal(result.hitRate, 66.7);
  assert.equal(result.stake, 3);
  assert.equal(result.returns, 5);
  assert.equal(result.netPnl, 2);
  assert.equal(result.roi, 66.7);
  assert.equal(result.avgOdds, 2.17);
});

test('a void returns stake but stays out of the hit rate', () => {
  const result = summariseO25Backtest([row(1.8, 'Win'), row(2, 'Void')]);

  assert.equal(result.settled, 2);
  assert.equal(result.voids, 1);
  assert.equal(result.hitRate, 100);
  assert.equal(result.returns, 2.8);
  assert.equal(result.netPnl, 0.8);
  assert.equal(result.roi, 40);
});

test('live-priced qualifiers are never staked', () => {
  const result = summariseO25Backtest([
    row(1.7, 'Lost', 'live'),
    row(1.4, 'Pending'),
  ]);

  assert.equal(result.picks, 2);
  assert.equal(result.settled, 0);
  assert.equal(result.stake, 0);
  assert.equal(result.roi, null);
  assert.equal(result.pending, 1);
});
