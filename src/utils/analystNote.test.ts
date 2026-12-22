import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAnalystNote,
  getAnalystNoteSource,
  gradeNoteOutcome,
  resolveAnalystNoteMarket,
  resolveCardNoteMarket,
  resolveGradedSelection,
} from './analystNote.ts';
import { evaluateMarketSettlement } from './accaMath.ts';
import { makeFixture, makeMarket } from './testFactories.ts';

const markets = () => [
  makeMarket('f-1x2-h', 2.0, '1X2', 'Home FC Win'),
  makeMarket('f-1x2-d', 3.4, '1X2', 'Draw'),
  makeMarket('f-1x2-a', 4.0, '1X2', 'Away FC Win'),
  makeMarket('f-dc-1x', 1.4, 'Double Chance', '1X (Home or Draw)'),
  makeMarket('f-dc-x2', 1.83, 'Double Chance', 'X2 (Draw or Away)'),
  makeMarket('f-dc-12', 1.5, 'Double Chance', '12 (Home or Away)'),
  makeMarket('f-ou-15', 1.2, 'Goals', 'Over 1.5 Goals'),
  makeMarket('f-btts-y', 1.8, 'BTTS', 'BTTS Yes'),
];

const fixture = (overrides = {}) =>
  makeFixture({ id: 'f', markets: markets(), ...overrides });

test('captured note market is used before parsing the advice text', () => {
  const resolved = resolveAnalystNoteMarket(
    fixture({ analystNoteMarketId: 'f-btts-y', modelAdvice: 'Over 1.5 Goals' }),
    'Over 1.5 Goals'
  );
  assert.equal(resolved?.id, 'f-btts-y');
});

test('a card note is graded by its own words, never by the captured advice market', () => {
  const withRecord = fixture({
    analystNoteMarketId: 'f-1x2-h',
    modelAdvice: 'Home Win',
  });

  // The stored advice is the wording the record was captured with, so the
  // captured link still answers for it.
  assert.equal(resolveCardNoteMarket(withRecord, 'Home Win')?.id, 'f-1x2-h');

  // Any other wording resolves from its own text: the Provider read line can
  // never borrow the model advice line's market, and so never its result.
  assert.equal(resolveCardNoteMarket(withRecord, 'Away Win')?.id, 'f-1x2-a');
  assert.equal(resolveCardNoteMarket(withRecord, 'Draw')?.id, 'f-1x2-d');

  // Guidance that names no single market stays ungraded rather than
  // inheriting the recorded selection.
  assert.equal(
    resolveCardNoteMarket(
      withRecord,
      'Use Double Chance or Over 1.5 Goals to balance variance.'
    ),
    null
  );

  // Same rule one level down: opting out of the record parses the text.
  assert.equal(
    resolveAnalystNoteMarket(withRecord, 'Away Win', { preferRecorded: false })
      ?.id,
    'f-1x2-a'
  );
});

test('goals and double-chance advice map to their priced markets', () => {
  assert.equal(
    resolveAnalystNoteMarket(fixture(), 'Over 1.5 Goals')?.id,
    'f-ou-15'
  );
  assert.equal(
    resolveAnalystNoteMarket(fixture(), 'Double Chance: Home or Draw')?.id,
    'f-dc-1x'
  );
});

test('one-sided 1X2 advice maps to the matching outcome', () => {
  assert.equal(resolveAnalystNoteMarket(fixture(), 'Away Win')?.id, 'f-1x2-a');
  assert.equal(resolveAnalystNoteMarket(fixture(), 'Draw')?.id, 'f-1x2-d');
});

test('generic guidance is never treated as a pick', () => {
  assert.equal(
    resolveAnalystNoteMarket(
      fixture(),
      'Use Double Chance or Over 1.5 Goals to balance ticket variance.'
    ),
    null
  );
});

test('a settled line is qualified even when the book never priced it', () => {
  // The capture holds the other two double chances but no 1X price — the
  // shape of the archived Atalanta card, whose advice was never qualified.
  const unpriced = fixture({
    markets: [
      makeMarket('f-dc-x2', 1.5, 'Double Chance', 'X2 (Draw or Away)'),
    ],
    modelAdvice: 'Double chance : Home FC or draw',
  });

  const selection = resolveGradedSelection(unpriced, unpriced.modelAdvice);
  assert.ok(selection, 'the selection resolves from the words alone');
  assert.equal(selection.id, 'f-dc-1x');
  assert.equal(evaluateMarketSettlement(unpriced, selection), 'Win');
  assert.equal(gradeNoteOutcome(unpriced, unpriced.modelAdvice, true), 'Win');
});

test('a result is only claimed once the match has settled', () => {
  const fx = fixture({
    markets: [],
    modelAdvice: 'Double chance : Home FC or draw',
  });

  assert.equal(gradeNoteOutcome(fx, fx.modelAdvice, true), 'Win');
  assert.equal(gradeNoteOutcome(fx, fx.modelAdvice, false), null);
});

test('a combination line is not graded as its first half', () => {
  const combo = fixture({
    markets: markets(),
    score: { home: 2, away: 1 },
    modelAdvice:
      'Combo Double chance : Home FC or draw and -3.5 goals',
  });

  assert.equal(resolveGradedSelection(combo, combo.modelAdvice), null);
  assert.equal(gradeNoteOutcome(combo, combo.modelAdvice, true), null);

  // Two alternative bets joined by "and" are a combination too.
  const twoBets = fixture({
    markets: markets(),
    modelAdvice: 'Double chance : Home FC or draw and Over 1.5 Goals',
  });
  assert.equal(gradeNoteOutcome(twoBets, twoBets.modelAdvice, true), null);
});

test('advice that names no bet is never given a result', () => {
  const fx = fixture({
    markets: [],
    modelAdvice: 'No predictions available',
  });

  assert.equal(resolveGradedSelection(fx, fx.modelAdvice), null);
  assert.equal(gradeNoteOutcome(fx, fx.modelAdvice, true), null);
});

test('each double chance pairing is read as its own side', () => {
  assert.equal(
    resolveGradedSelection(fixture(), 'Double chance : Home FC or draw')?.id,
    'f-dc-1x'
  );
  assert.equal(
    resolveGradedSelection(fixture(), 'Double chance : draw or Away FC')?.id,
    'f-dc-x2'
  );
  assert.equal(
    resolveGradedSelection(fixture(), 'Double chance : Home FC or Away FC')?.id,
    'f-dc-12'
  );
  // Generic side words, no team name at all.
  assert.equal(
    resolveGradedSelection(fixture(), 'Double chance : Home or Away')?.id,
    'f-dc-12'
  );
});

test('a stale captured link never overrules the words on the card', () => {
  // The archived Borac Banja Luka 0-6 Riga card: the advice named the away
  // side ("draw or Riga" is X2), but the capture recorded dc-1x, so the card
  // read "Note: Lost" while X2 had actually won. The words are what the user
  // is shown, so they — never the stored link — decide the result.
  const borac = fixture({
    homeTeam: 'Borac Banja Luka',
    awayTeam: 'Riga',
    analystNoteMarketId: 'f-dc-1x',
    modelAdvice: 'Double chance : draw or Riga',
    score: { home: 0, away: 6 },
  });

  const selection = resolveGradedSelection(borac, borac.modelAdvice);
  assert.equal(selection?.id, 'f-dc-x2');
  assert.equal(gradeNoteOutcome(borac, borac.modelAdvice, true), 'Win');
});

test('persisted advice wins, with the fresh API note as fallback', () => {
  assert.equal(
    getAnalystNote(
      fixture({ modelAdvice: 'Home Win', analystNoteMarketId: 'f-1x2-h' }),
      'Away Win'
    ),
    'Home Win'
  );
  assert.equal(getAnalystNote(fixture(), '  Away Win  '), 'Away Win');
});

test('every fixture gets an automatic board-derived note', () => {
  const note = getAnalystNote(fixture());
  assert.match(note ?? '', /Price board's clearest line is Over 1\.5 Goals/);
  assert.match(note ?? '', /Recent form favours Home FC/);
});

test('generic on-demand fallback does not replace the derived note', () => {
  const note = getAnalystNote(
    fixture(),
    'Use Double Chance or Over 1.5 Goals to balance ticket variance.'
  );
  assert.doesNotMatch(note ?? '', /balance ticket variance/);
});

test('derived notes are research reads, never settled bets', () => {
  assert.equal(getAnalystNoteSource(fixture()), 'derived');
  assert.equal(getAnalystNoteSource(fixture({ modelAdvice: 'Home Win' })), 'persisted');
  assert.equal(getAnalystNoteSource(fixture(), 'Away Win'), 'fresh');
});
