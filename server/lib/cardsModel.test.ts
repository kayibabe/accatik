import test from 'node:test';
import assert from 'node:assert/strict';
import type { Fixture } from '../../src/types/fixtures.ts';
import {
  buildCardsModelFile,
  cardsCentralRange,
  cardsLineProbabilities,
  cardsOverProbability,
  cardsPmf,
  competitionKey,
  dropUnavailableZeros,
  evaluateCardsModel,
  predictCards,
  teamKey,
  toCardsMatchSample,
  type CardsMatchSample,
} from './cardsModel.ts';
import type { CachedCardEvents } from './refereeHistory.ts';

function sample(overrides: Partial<CardsMatchSample> = {}): CardsMatchSample {
  return {
    fixtureId: '1',
    dateIso: '2026-12-01',
    competitionKey: 'league:1',
    competitionLabel: 'League',
    refereeKey: null,
    homeTeamKey: 'team:1',
    awayTeamKey: 'team:2',
    cards: 4,
    homeCards: 2,
    awayCards: 2,
    ...overrides,
  };
}

test('the negative-binomial pmf sums to one', () => {
  for (const [mean, dispersion] of [
    [4.3, 0.15],
    [2, 0.3],
    [8, 0.05],
  ]) {
    let sum = 0;
    for (let k = 0; k <= 80; k += 1) sum += cardsPmf(mean, dispersion, k);
    assert.ok(Math.abs(sum - 1) < 1e-6, `pmf sums to ${sum}`);
  }
});

test('over probabilities rise with the mean and pair with under', () => {
  const low = cardsOverProbability(3, 0.15, 3.5);
  const high = cardsOverProbability(6, 0.15, 3.5);
  assert.ok(low < high);
  for (const line of cardsLineProbabilities(4.3, 0.15)) {
    assert.ok(line.over >= 0 && line.over <= 1);
    assert.ok(Math.abs(line.over + line.under - 1) < 1e-9);
  }
});

test('an empty fit still predicts from the global prior', () => {
  const model = buildCardsModelFile([]);
  assert.equal(model.matches, 0);
  assert.equal(model.globalMean, 4.3);
  const forecast = predictCards(model, {});
  assert.equal(forecast.source, 'global');
  assert.equal(forecast.sampleSize, 0);
  assert.equal(forecast.expectedCards, 4.3);
  assert.equal(forecast.lines.length, 4);
});

test('a referee with many matches outranks a one-match outlier', () => {
  const samples = [
    ...Array.from({ length: 100 }, (_, index) =>
      sample({
        fixtureId: `x${index}`,
        refereeKey: 'ref-x',
        cards: 8,
        homeCards: 4,
        awayCards: 4,
      })
    ),
    ...Array.from({ length: 100 }, (_, index) =>
      sample({
        fixtureId: `o${index}`,
        refereeKey: 'ref-o',
        cards: 2,
        homeCards: 1,
        awayCards: 1,
      })
    ),
    sample({
      fixtureId: 'y',
      refereeKey: 'ref-y',
      cards: 12,
      homeCards: 6,
      awayCards: 6,
    }),
  ];
  const model = buildCardsModelFile(samples);
  const many = predictCards(model, { refereeName: 'Ref X' });
  const one = predictCards(model, { refereeName: 'Ref Y' });
  assert.ok(many.expectedCards > one.expectedCards);
  // Shrunk towards the global rate, never the raw 8-card average.
  assert.ok(many.expectedCards < 8);
  assert.ok(many.expectedCards > model.globalMean);
  assert.equal(many.source, 'referee');
});

test('the source falls back from referee to competition to global', () => {
  const samples = [
    ...Array.from({ length: 25 }, (_, index) =>
      sample({ fixtureId: `c${index}`, competitionKey: 'league:9' })
    ),
    sample({
      fixtureId: 'thin',
      competitionKey: 'league:9',
      refereeKey: 'ref-thin',
    }),
  ];
  const model = buildCardsModelFile(samples);
  assert.equal(
    predictCards(model, { competitionKey: 'league:9' }).source,
    'competition'
  );
  // One referee match is blended in, but it never claims to be the source.
  const thin = predictCards(model, {
    competitionKey: 'league:9',
    refereeName: 'Ref Thin',
  });
  assert.equal(thin.source, 'competition');
  assert.match(thin.note, /below the 10-match floor/);
  assert.equal(predictCards(model, {}).source, 'global');
});

test('zero-card matches survive only where the feed is credible', () => {
  const rows = [
    // A covered competition: one plausible card-free match stays.
    sample({ fixtureId: 'a', competitionKey: 'league:1', cards: 4 }),
    sample({ fixtureId: 'b', competitionKey: 'league:1', cards: 6 }),
    sample({ fixtureId: 'c', competitionKey: 'league:1', cards: 0 }),
    // Mostly silent: its zeros are missing coverage, its carded match is real.
    sample({ fixtureId: 'd', competitionKey: 'league:2', cards: 0 }),
    sample({ fixtureId: 'e', competitionKey: 'league:2', cards: 0 }),
    sample({ fixtureId: 'f', competitionKey: 'league:2', cards: 2 }),
    // Fully silent: nothing proves the feed works, so nothing is kept.
    sample({ fixtureId: 'g', competitionKey: 'league:3', cards: 0 }),
    sample({ fixtureId: 'h', competitionKey: 'league:3', cards: 0 }),
  ];
  const kept = dropUnavailableZeros(rows)
    .map((row) => row.fixtureId)
    .sort();
  assert.deepEqual(kept, ['a', 'b', 'c', 'f']);

  // The same rows without the filter would halve the global mean.
  assert.equal(buildCardsModelFile(rows).globalMean, 3);
});

test('the dispersion stays inside its bounded range', () => {
  const model = buildCardsModelFile([sample()]);
  assert.ok(model.dispersion >= 0.02 && model.dispersion <= 0.6);
});

test('event samples join the fixture metadata and skip unknown matches', () => {
  const fixture = {
    id: '77',
    homeTeam: 'Home',
    awayTeam: 'Away',
    homeTeamId: 10,
    awayTeamId: 20,
    competition: 'Cup',
    country: 'England',
    leagueId: 5,
    matchDate: '1 Dec 2026',
    matchDateIso: '2026-12-01',
    kickoffTime: '20:00',
    status: 'Finished',
    venue: 'Ground',
    formHome: 'WW',
    formAway: 'LL',
    tacticalSummary: '',
    recommendedPickId: '',
    hasLiveOdds: false,
    markets: [],
  } satisfies Fixture;
  const events: CachedCardEvents = {
    fixtureId: '77',
    capturedAt: '2026-12-01T22:00:00.000Z',
    yellow: 3,
    red: 1,
    homeYellow: 2,
    homeRed: 0,
    awayYellow: 1,
    awayRed: 1,
  };

  assert.equal(toCardsMatchSample(fixture, undefined, {}), null);
  assert.equal(
    toCardsMatchSample(fixture, { ...events, unavailable: true }, {}),
    null
  );
  const joined = toCardsMatchSample(fixture, events, { '77': 'A. Ref' });
  assert.ok(joined);
  assert.equal(joined.cards, 4);
  assert.equal(joined.homeCards, 2);
  assert.equal(joined.awayCards, 2);
  assert.equal(joined.refereeKey, 'a-ref');
  assert.equal(joined.competitionKey, 'league:5');
  assert.equal(joined.homeTeamKey, 'team:10');
  assert.equal(competitionKey(fixture), 'league:5');
  assert.equal(teamKey('Home', undefined), 'team:home');
});

test('the chronological holdout reports both model and baseline scores', () => {
  const samples = Array.from({ length: 80 }, (_, index) =>
    sample({
      fixtureId: `m${index}`,
      dateIso: `2026-${String(1 + Math.floor(index / 28)).padStart(2, '0')}-${String(
        1 + (index % 28)
      ).padStart(2, '0')}`,
      refereeKey: index % 2 === 0 ? 'ref-a' : 'ref-b',
      cards: index % 2 === 0 ? 6 : 3,
      homeCards: 2,
      awayCards: 2,
    })
  );
  const evaluation = evaluateCardsModel(samples);
  assert.ok(evaluation);
  assert.equal(evaluation.trainMatches + evaluation.testMatches, 80);
  assert.ok(Number.isFinite(evaluation.modelLogLoss));
  assert.ok(Number.isFinite(evaluation.baselineLogLoss));
  assert.ok(Number.isFinite(evaluation.modelBrier));
  assert.ok(Number.isFinite(evaluation.baselineBrier));
});

test('the holdout is skipped while the sample is too small', () => {
  assert.equal(evaluateCardsModel([sample(), sample({ fixtureId: '2' })]), null);
});

test('an average team leaves the mean at the global rate', () => {
  const samples = Array.from({ length: 30 }, (_, index) =>
    sample({
      fixtureId: `avg${index}`,
      homeTeamKey: 'team:avg-h',
      awayTeamKey: 'team:avg-a',
      cards: 4,
      homeCards: 2,
      awayCards: 2,
    })
  );
  const model = buildCardsModelFile(samples);
  const withTeams = predictCards(model, {
    homeTeamKey: 'team:avg-h',
    awayTeamKey: 'team:avg-a',
  });
  // One side's table must be compared with one side's average: dividing both
  // by the match total would quarter the forecast.
  assert.ok(
    Math.abs(withTeams.expectedCards - model.globalMean) < 1e-9,
    `${withTeams.expectedCards} vs ${model.globalMean}`
  );
});

test('provider team rates fill in teams the archive has never seen', () => {
  const samples = Array.from({ length: 20 }, (_, index) =>
    sample({
      fixtureId: `p${index}`,
      homeTeamKey: 'team:1',
      awayTeamKey: 'team:2',
      cards: 4,
      homeCards: 2,
      awayCards: 2,
    })
  );
  const model = buildCardsModelFile(samples, 0, {
    'team:hot': { matches: 20, cards: 60 },
    'team:calm': { matches: 20, cards: 10 },
  });
  const hot = predictCards(model, { homeTeamKey: 'team:hot' });
  const calm = predictCards(model, { homeTeamKey: 'team:calm' });
  assert.ok(hot.expectedCards > model.globalMean);
  assert.ok(calm.expectedCards < model.globalMean);
});

test('the archive sample wins when it is larger than the provider rate', () => {
  const samples = Array.from({ length: 40 }, (_, index) =>
    sample({
      fixtureId: `a${index}`,
      homeTeamKey: 'team:1',
      awayTeamKey: 'team:2',
      cards: 4,
      homeCards: 2,
      awayCards: 2,
    })
  );
  const model = buildCardsModelFile(samples, 0, {
    'team:1': { matches: 5, cards: 25 },
  });
  assert.equal(model.homeTeams['team:1']?.matches, 40);
});

test('team history becomes the source once both teams have enough matches', () => {
  const samples = Array.from({ length: 30 }, (_, index) =>
    sample({
      fixtureId: `t${index}`,
      homeTeamKey: 'team:h',
      awayTeamKey: 'team:a',
      cards: 4,
      homeCards: 2,
      awayCards: 2,
    })
  );
  const model = buildCardsModelFile(samples);
  const forecast = predictCards(model, {
    homeTeamKey: 'team:h',
    awayTeamKey: 'team:a',
  });
  assert.equal(forecast.source, 'teams');
  assert.equal(forecast.sampleSize, 30);
});

test('the central range brackets the mean and widens with dispersion', () => {
  const tight = cardsCentralRange(4, 0.02);
  const wide = cardsCentralRange(4, 0.4);
  assert.ok(tight.low <= 4 && tight.high >= 4);
  assert.ok(wide.high - wide.low > tight.high - tight.low);
});

test('a match-specific claim needs a holdout that beats the baseline', () => {
  const model = buildCardsModelFile([sample()]);
  model.evaluation = {
    trainMatches: 60,
    testMatches: 27,
    modelLogLoss: 0.7,
    baselineLogLoss: 0.74,
    modelBrier: 0.26,
    baselineBrier: 0.27,
  };
  assert.equal(predictCards(model, {}).validated, true);
  model.evaluation = { ...model.evaluation, modelLogLoss: 0.8 };
  assert.equal(predictCards(model, {}).validated, false);
  model.evaluation = null;
  assert.equal(predictCards(model, {}).validated, false);
});

test('a card-heavy team raises the mean and a light one lowers it', () => {
  const samples = [
    ...Array.from({ length: 20 }, (_, index) =>
      sample({
        fixtureId: `hot${index}`,
        homeTeamKey: 'team:hot',
        awayTeamKey: 'team:avg-a',
        cards: 6,
        homeCards: 4,
        awayCards: 2,
      })
    ),
    ...Array.from({ length: 20 }, (_, index) =>
      sample({
        fixtureId: `light${index}`,
        homeTeamKey: 'team:light',
        awayTeamKey: 'team:avg-a',
        cards: 3,
        homeCards: 1,
        awayCards: 2,
      })
    ),
  ];
  const model = buildCardsModelFile(samples);
  const hot = predictCards(model, {
    homeTeamKey: 'team:hot',
    awayTeamKey: 'team:avg-a',
  });
  const light = predictCards(model, {
    homeTeamKey: 'team:light',
    awayTeamKey: 'team:avg-a',
  });
  assert.ok(hot.expectedCards > model.globalMean);
  assert.ok(light.expectedCards < model.globalMean);
});
