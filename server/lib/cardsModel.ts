import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Fixture } from '../../src/types/fixtures.ts';
import type {
  CardsForecast,
  CardsForecastSource,
  CardsLineProbability,
} from '../../src/types/cards.ts';
import { writeJsonAtomic } from './atomicWrite.ts';
import {
  MIN_REFEREE_SAMPLE,
  normalizeRefereeKey,
  refereeDataDir,
  type CachedCardEvents,
} from './refereeHistory.ts';

/**
 * Card-market base rates, fitted from our own archive.
 *
 * The model is deliberately small and hierarchical: a competition rate, a
 * shrunk referee factor and a shrunk factor for each team's own cards, all
 * multiplied into one mean. Probabilities then come from a negative binomial,
 * because card counts are overdispersed relative to a Poisson. Every table
 * shrinks towards the global rate with a fixed prior, so a referee with three
 * matches nudges the mean instead of swinging it.
 */

export const CARDS_MODEL_VERSION = 1;
/** Half lines the card market is normally quoted at. */
export const CARDS_LINES = [2.5, 3.5, 4.5, 5.5] as const;

/** Fallback mean when the archive holds no card events at all. */
const GLOBAL_DEFAULT_MEAN = 4.3;
/** Matches of prior weight pulling a competition rate to the global rate. */
const COMPETITION_PRIOR = 20;
/** Matches of prior weight pulling a referee rate to the global rate. */
const REFEREE_PRIOR = 8;
/** Matches of prior weight pulling a team rate to the global rate. */
const TEAM_PRIOR = 8;
/** A single referee or team may never move the mean beyond these factors. */
const MIN_FACTOR = 0.55;
const MAX_FACTOR = 1.8;
/** Dispersion prior, and the range a fitted model may report. */
const DEFAULT_DISPERSION = 0.15;
const MIN_DISPERSION = 0.02;
const MAX_DISPERSION = 0.6;
const MIN_MEAN = 0.5;
const MAX_MEAN = 15;

export interface CardsRateStat {
  matches: number;
  /** Mean cards per match, shrunk towards the global rate. */
  mean: number;
}

export interface CardsModelFile {
  version: number;
  updatedAt: string;
  /** Card-event matches the fit saw. */
  matches: number;
  globalMean: number;
  dispersion: number;
  /** Keyed by `league:<id>` (or the country and competition name). */
  competitions: Record<string, CardsRateStat>;
  /** Keyed by the accent-insensitive referee name. */
  referees: Record<string, CardsRateStat>;
  homeTeams: Record<string, CardsRateStat>;
  awayTeams: Record<string, CardsRateStat>;
  /**
   * Average cards per side. Team tables hold one side's cards, so they must be
   * compared with the same side's average, never with the match total.
   * Optional: model files written before this field fall back to half the
   * global mean.
   */
  homeTeamBaseline?: number;
  awayTeamBaseline?: number;
  /** Chronological holdout score, written by the build script. */
  evaluation?: CardsModelEvaluation | null;
}

/** One finished match with card events, joined to its fixture metadata. */
export interface CardsMatchSample {
  fixtureId: string;
  dateIso: string;
  competitionKey: string;
  competitionLabel: string;
  refereeKey: string | null;
  homeTeamKey: string;
  awayTeamKey: string;
  /** Yellow + red, the same count the referee history reports. */
  cards: number;
  homeCards: number;
  awayCards: number;
}

export interface CardsForecastInput {
  competitionKey?: string | null;
  competitionLabel?: string | null;
  refereeName?: string | null;
  homeTeamKey?: string | null;
  awayTeamKey?: string | null;
}

export interface CardsModelEvaluation {
  trainMatches: number;
  testMatches: number;
  modelLogLoss: number;
  baselineLogLoss: number;
  modelBrier: number;
  baselineBrier: number;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function normalizeKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Stable competition key: the upstream league id when the fixture has one. */
export function competitionKey(
  fixture: Pick<Fixture, 'leagueId' | 'competition' | 'country'>
): string {
  return fixture.leagueId !== undefined && fixture.leagueId !== null
    ? `league:${fixture.leagueId}`
    : `comp:${normalizeKey(`${fixture.country}-${fixture.competition}`)}`;
}

/** Stable team key: the upstream team id when the fixture has one. */
export function teamKey(
  team: string,
  teamId: number | null | undefined
): string {
  return teamId !== undefined && teamId !== null
    ? `team:${teamId}`
    : `team:${normalizeKey(team)}`;
}

/**
 * Joins one cached event feed to its archived fixture. Returns null when the
 * fixture or its card events are missing: a match without events is unknown,
 * never a zero-card match.
 */
export function toCardsMatchSample(
  fixture: Fixture,
  cached: CachedCardEvents | undefined,
  identities: Record<string, string>
): CardsMatchSample | null {
  if (!cached || cached.unavailable) return null;
  const referee = fixture.referee?.trim() || identities[fixture.id] || null;
  return {
    fixtureId: fixture.id,
    dateIso: fixture.matchDateIso,
    competitionKey: competitionKey(fixture),
    competitionLabel: fixture.competition,
    refereeKey: referee ? normalizeRefereeKey(referee) : null,
    homeTeamKey: teamKey(fixture.homeTeam, fixture.homeTeamId),
    awayTeamKey: teamKey(fixture.awayTeam, fixture.awayTeamId),
    cards: cached.yellow + cached.red,
    homeCards: cached.homeYellow + cached.homeRed,
    awayCards: cached.awayYellow + cached.awayRed,
  };
}

/**
 * Drops zero-card matches that are really missing event coverage.
 *
 * The feed is silent for some competitions (all-zero groups) and patchy in
 * others, which would otherwise read as a wave of card-free matches. A
 * competition keeps its zeros only when its carded matches make them plausible
 * (Poisson zero share, plus two matches of slack) and they are a minority of
 * its sample. Carded matches are always kept.
 */
export function dropUnavailableZeros(
  samples: CardsMatchSample[]
): CardsMatchSample[] {
  const groups = new Map<string, CardsMatchSample[]>();
  for (const sample of samples) {
    const group = groups.get(sample.competitionKey) ?? [];
    group.push(sample);
    groups.set(sample.competitionKey, group);
  }

  const kept: CardsMatchSample[] = [];
  for (const group of groups.values()) {
    const carded = group.filter((sample) => sample.cards > 0);
    // No carded match proves the feed works here: treat the whole group as
    // uncovered rather than as a competition nobody ever gets booked in.
    if (carded.length === 0) continue;
    kept.push(...carded);

    const zeros = group.filter((sample) => sample.cards === 0);
    if (zeros.length === 0) continue;
    const mean =
      carded.reduce((sum, sample) => sum + sample.cards, 0) / carded.length;
    const allowedZeros = Math.ceil(group.length * Math.exp(-mean) + 2);
    if (zeros.length / group.length <= 0.5 && zeros.length <= allowedZeros) {
      kept.push(...zeros);
    }
  }
  return kept;
}

function rateTable(
  rows: Array<{ key: string | null; cards: number }>,
  priorMatches: number,
  priorMean: number
): Record<string, CardsRateStat> {
  const groups = new Map<string, { matches: number; cards: number }>();
  for (const row of rows) {
    if (!row.key) continue;
    const group = groups.get(row.key) ?? { matches: 0, cards: 0 };
    group.matches += 1;
    group.cards += row.cards;
    groups.set(row.key, group);
  }
  const table: Record<string, CardsRateStat> = {};
  for (const [key, group] of groups) {
    table[key] = {
      matches: group.matches,
      mean: round(
        (group.cards + priorMatches * priorMean) /
          (group.matches + priorMatches),
        3
      ),
    };
  }
  return table;
}

function statFor(
  table: Record<string, CardsRateStat>,
  key: string | null | undefined
): CardsRateStat | undefined {
  return key ? table[key] : undefined;
}

/** The fitted mean for one match, shared by fitting and prediction. */
function meanFor(model: CardsModelFile, input: CardsForecastInput): number {
  const scale = Math.max(model.globalMean, MIN_MEAN);
  const base =
    statFor(model.competitions, input.competitionKey)?.mean ??
    model.globalMean;
  const referee = statFor(model.referees, input.refereeName
    ? normalizeRefereeKey(input.refereeName)
    : null);
  const home = statFor(model.homeTeams, input.homeTeamKey);
  const away = statFor(model.awayTeams, input.awayTeamKey);
  // Team tables hold one side's cards, so each is compared with that side's
  // average. Dividing both by the match total would multiply two ~0.5 factors
  // and quarter an otherwise ordinary forecast.
  const homeBaseline = Math.max(
    model.homeTeamBaseline ?? scale / 2,
    MIN_MEAN
  );
  const awayBaseline = Math.max(
    model.awayTeamBaseline ?? scale / 2,
    MIN_MEAN
  );

  const factor = (
    stat: CardsRateStat | undefined,
    baseline: number
  ): number => clamp(stat ? stat.mean / baseline : 1, MIN_FACTOR, MAX_FACTOR);

  return clamp(
    base * factor(referee, scale) * factor(home, homeBaseline) * factor(away, awayBaseline),
    MIN_MEAN,
    MAX_MEAN
  );
}

/**
 * Fits the rate tables and the dispersion from card-event samples. An empty
 * sample still returns a usable model: the global prior and no factors.
 */
export function buildCardsModelFile(
  samples: CardsMatchSample[],
  nowMs: number = Date.now(),
  teamStats: Record<string, { matches: number; cards: number }> = {}
): CardsModelFile {
  const usable = dropUnavailableZeros(samples);
  const matches = usable.length;
  const totalCards = usable.reduce((sum, sample) => sum + sample.cards, 0);
  const globalMean =
    matches > 0 ? round(totalCards / matches, 3) : GLOBAL_DEFAULT_MEAN;
  const homeCards = usable.reduce((sum, sample) => sum + sample.homeCards, 0);
  const awayCards = usable.reduce((sum, sample) => sum + sample.awayCards, 0);
  // One side's average, used to centre the team tables. Without it a team with
  // an ordinary record would still read as a low-card outlier against the
  // match total.
  const homeTeamBaseline =
    matches > 0 ? round(homeCards / matches, 3) : round(globalMean / 2, 3);
  const awayTeamBaseline =
    matches > 0 ? round(awayCards / matches, 3) : round(globalMean / 2, 3);

  const model: CardsModelFile = {
    version: CARDS_MODEL_VERSION,
    updatedAt: new Date(nowMs).toISOString(),
    matches,
    globalMean,
    dispersion: DEFAULT_DISPERSION,
    competitions: rateTable(
      usable.map((sample) => ({
        key: sample.competitionKey,
        cards: sample.cards,
      })),
      COMPETITION_PRIOR,
      globalMean
    ),
    referees: rateTable(
      usable.map((sample) => ({
        key: sample.refereeKey,
        cards: sample.cards,
      })),
      REFEREE_PRIOR,
      globalMean
    ),
    homeTeams: rateTable(
      usable.map((sample) => ({
        key: sample.homeTeamKey,
        cards: sample.homeCards,
      })),
      TEAM_PRIOR,
      homeTeamBaseline
    ),
    awayTeams: rateTable(
      usable.map((sample) => ({
        key: sample.awayTeamKey,
        cards: sample.awayCards,
      })),
      TEAM_PRIOR,
      awayTeamBaseline
    ),
    homeTeamBaseline,
    awayTeamBaseline,
    evaluation: null,
  };

  // Season totals from the provider fill in teams the archive has never seen.
  // They describe the same matches the archive would, so the larger sample is
  // kept rather than counted twice.
  mergeTeamRates(model.homeTeams, teamStats, TEAM_PRIOR, homeTeamBaseline);
  mergeTeamRates(model.awayTeams, teamStats, TEAM_PRIOR, awayTeamBaseline);

  // Marginal method of moments for the negative-binomial dispersion:
  // E[(y - mu)^2] = mu + alpha * mu^2. Using the marginal spread rather than
  // the in-sample residual keeps the intervals honest: the conditional
  // residual of a model fitted on the same matches is optimistically small.
  const mean = matches > 0 ? totalCards / matches : GLOBAL_DEFAULT_MEAN;
  const variance =
    matches > 1
      ? usable.reduce((sum, sample) => sum + (sample.cards - mean) ** 2, 0) /
        (matches - 1)
      : mean;
  const raw = mean > 0 ? (variance - mean) / (mean * mean) : 0;
  const weighted =
    (matches * Math.max(raw, MIN_DISPERSION) +
      10 * DEFAULT_DISPERSION) /
    (matches + 10);
  model.dispersion = round(
    clamp(weighted, MIN_DISPERSION, MAX_DISPERSION),
    4
  );

  return model;
}

/**
 * P(X = k) for a negative binomial with the given mean and dispersion
 * (variance = mean + dispersion * mean^2).
 */
export function cardsPmf(
  mean: number,
  dispersion: number,
  k: number
): number {
  const mu = clamp(mean, MIN_MEAN, MAX_MEAN);
  const alpha = clamp(dispersion, MIN_DISPERSION, MAX_DISPERSION);
  const size = 1 / alpha;
  const p = size / (size + mu);
  let pmf = p ** size;
  for (let i = 1; i <= k; i += 1) {
    pmf *= ((i - 1 + size) / i) * (1 - p);
  }
  return pmf;
}

function mergeTeamRates(
  table: Record<string, CardsRateStat>,
  stats: Record<string, { matches: number; cards: number }>,
  priorMatches: number,
  priorMean: number
): void {
  for (const [key, stat] of Object.entries(stats)) {
    if (!Number.isFinite(stat.matches) || stat.matches <= 0) continue;
    const existing = table[key];
    if (existing && existing.matches >= stat.matches) continue;
    table[key] = {
      matches: stat.matches,
      mean: round(
        (stat.cards + priorMatches * priorMean) / (stat.matches + priorMatches),
        3
      ),
    };
  }
}

/** The central range of total cards, e.g. the 80% interval around the mean. */
export function cardsCentralRange(
  mean: number,
  dispersion: number,
  coverage = 0.8
): { low: number; high: number } {
  const tail = (1 - coverage) / 2;
  let cdf = 0;
  let low = 0;
  let high = 0;
  let lowSet = false;
  for (let k = 0; k <= 60; k += 1) {
    cdf += cardsPmf(mean, dispersion, k);
    if (!lowSet && cdf >= tail) {
      low = k;
      lowSet = true;
    }
    if (cdf >= 1 - tail) {
      high = k;
      break;
    }
  }
  return { low, high: Math.max(high, low) };
}

/** P(total cards > line) for a half line such as 3.5. */
export function cardsOverProbability(
  mean: number,
  dispersion: number,
  line: number
): number {
  const bound = Math.max(Math.floor(line), 0);
  let cdf = 0;
  for (let k = 0; k <= bound; k += 1) {
    cdf += cardsPmf(mean, dispersion, k);
  }
  return clamp(1 - cdf, 0, 1);
}

/** Over/under pairs at every standard line. */
export function cardsLineProbabilities(
  mean: number,
  dispersion: number,
  lines: readonly number[] = CARDS_LINES
): CardsLineProbability[] {
  return lines.map((line) => {
    const over = round(cardsOverProbability(mean, dispersion, line), 4);
    return { line, over, under: round(1 - over, 4) };
  });
}

/** Team matches needed before team data outranks a competition rate. */
const MIN_TEAM_SOURCE_SAMPLE = 8;

function sourceOf(
  model: CardsModelFile,
  input: CardsForecastInput
): { source: CardsForecastSource; sampleSize: number; refereeMatches: number } {
  const referee = statFor(
    model.referees,
    input.refereeName ? normalizeRefereeKey(input.refereeName) : null
  );
  const refereeMatches = referee?.matches ?? 0;
  // Below the shared floor the referee is still blended in, but another rate
  // is what the number really rests on.
  if (referee && referee.matches >= MIN_REFEREE_SAMPLE) {
    return { source: 'referee', sampleSize: referee.matches, refereeMatches };
  }
  const home = statFor(model.homeTeams, input.homeTeamKey);
  const away = statFor(model.awayTeams, input.awayTeamKey);
  const teamSamples = [home?.matches, away?.matches].filter(
    (matches): matches is number => typeof matches === 'number' && matches > 0
  );
  const teamSample = teamSamples.length > 0 ? Math.min(...teamSamples) : 0;
  const competition = statFor(model.competitions, input.competitionKey);
  // Two teams with real history are more specific than a competition rate
  // fitted on a handful of matches.
  if (teamSample >= MIN_TEAM_SOURCE_SAMPLE) {
    return { source: 'teams', sampleSize: teamSample, refereeMatches };
  }
  if (competition && competition.matches > 0) {
    return {
      source: 'competition',
      sampleSize: competition.matches,
      refereeMatches,
    };
  }
  if (teamSample > 0) {
    return { source: 'teams', sampleSize: teamSample, refereeMatches };
  }
  return { source: 'global', sampleSize: model.matches, refereeMatches };
}

function forecastNote(
  source: CardsForecastSource,
  sampleSize: number,
  input: CardsForecastInput,
  refereeMatches: number
): string {
  const competition = input.competitionLabel?.trim();
  const context = competition ? ` in ${competition}` : '';
  if (source === 'referee') {
    return `Referee history (${sampleSize} archived matches) blended with the competition rate${context}, adjusted for both teams. A base rate, not a team-news or match-state model.`;
  }
  if (source === 'competition') {
    return `${
      refereeMatches > 0
        ? `Only ${refereeMatches} archived match(es) for this referee, below the ${MIN_REFEREE_SAMPLE}-match floor`
        : 'No referee history yet'
    }: the competition rate${context} over ${sampleSize} archived matches leads, adjusted for both teams.`;
  }
  if (source === 'teams') {
    return `Team card history (${sampleSize} matches) adjusted from the competition and referee rates. A base rate, not a team-news or match-state model.`;
  }
  return `No referee, competition or team history yet: the archive average over ${sampleSize} matches. Every match without its own history shows this same line.`;
}

/** One forecast for a match, with the source of its mean made explicit. */
export function predictCards(
  model: CardsModelFile,
  input: CardsForecastInput
): CardsForecast {
  const expectedCards = round(meanFor(model, input), 2);
  const { source, sampleSize, refereeMatches } = sourceOf(model, input);
  const range = cardsCentralRange(expectedCards, model.dispersion);
  const evaluation = model.evaluation ?? null;
  // The promotion gate: a match-specific line is only trusted once the
  // holdout beats a constant average on both scores. Without an evaluation
  // the model has not earned that claim.
  const validated =
    evaluation !== null &&
    evaluation.modelLogLoss <= evaluation.baselineLogLoss &&
    evaluation.modelBrier <= evaluation.baselineBrier;
  return {
    expectedCards,
    source,
    sampleSize,
    dispersion: model.dispersion,
    rangeLow: range.low,
    rangeHigh: range.high,
    validated,
    lines: cardsLineProbabilities(expectedCards, model.dispersion),
    note: forecastNote(source, sampleSize, input, refereeMatches),
  };
}

/** Convenience join for a slate fixture. */
export function cardsForecastForFixture(
  model: CardsModelFile,
  fixture: Pick<
    Fixture,
    | 'leagueId'
    | 'competition'
    | 'country'
    | 'referee'
    | 'homeTeam'
    | 'awayTeam'
    | 'homeTeamId'
    | 'awayTeamId'
  >
): CardsForecast {
  return predictCards(model, {
    competitionKey: competitionKey(fixture),
    competitionLabel: fixture.competition,
    refereeName: fixture.referee ?? null,
    homeTeamKey: teamKey(fixture.homeTeam, fixture.homeTeamId),
    awayTeamKey: teamKey(fixture.awayTeam, fixture.awayTeamId),
  });
}

function logLoss(probability: number, outcome: boolean): number {
  const p = clamp(probability, 1e-6, 1 - 1e-6);
  return outcome ? -Math.log(p) : -Math.log(1 - p);
}

/**
 * Chronological holdout: fit on the older share, score the newer matches for
 * Over 3.5 and Over 4.5, and compare with the global-mean baseline. Returns
 * null until there are enough matches for the split to mean anything.
 */
export function evaluateCardsModel(
  samples: CardsMatchSample[],
  trainShare = 0.7
): CardsModelEvaluation | null {
  const usable = dropUnavailableZeros(samples);
  if (usable.length < 40) return null;
  const ordered = [...usable].sort(
    (a, b) =>
      a.dateIso.localeCompare(b.dateIso) || a.fixtureId.localeCompare(b.fixtureId)
  );
  const split = Math.max(20, Math.floor(ordered.length * trainShare));
  const train = ordered.slice(0, split);
  const test = ordered.slice(split);
  if (test.length === 0) return null;

  const model = buildCardsModelFile(train, 0);
  let modelLog = 0;
  let baselineLog = 0;
  let modelBrier = 0;
  let baselineBrier = 0;
  let scored = 0;

  for (const sample of test) {
    const prediction = predictCards(model, {
      competitionKey: sample.competitionKey,
      refereeName: sample.refereeKey,
      homeTeamKey: sample.homeTeamKey,
      awayTeamKey: sample.awayTeamKey,
    });
    for (const line of [3.5, 4.5]) {
      const over = prediction.lines.find((item) => item.line === line)?.over ??
        cardsOverProbability(prediction.expectedCards, prediction.dispersion, line);
      // The baseline is a constant average with the same spread, so the
      // comparison isolates what the hierarchy adds over a flat rate.
      const baseline = cardsOverProbability(
        model.globalMean,
        model.dispersion,
        line
      );
      const outcome = sample.cards > line;
      modelLog += logLoss(over, outcome);
      baselineLog += logLoss(baseline, outcome);
      modelBrier += (over - (outcome ? 1 : 0)) ** 2;
      baselineBrier += (baseline - (outcome ? 1 : 0)) ** 2;
      scored += 1;
    }
  }

  return {
    trainMatches: train.length,
    testMatches: test.length,
    modelLogLoss: round(modelLog / scored, 4),
    baselineLogLoss: round(baselineLog / scored, 4),
    modelBrier: round(modelBrier / scored, 4),
    baselineBrier: round(baselineBrier / scored, 4),
  };
}

export function cardsModelPath(): string {
  return path.join(refereeDataDir(), 'cards-model.json');
}

export async function readCardsModel(): Promise<CardsModelFile | null> {
  try {
    const parsed = JSON.parse(
      await fs.readFile(cardsModelPath(), 'utf8')
    ) as CardsModelFile;
    if (
      !parsed ||
      typeof parsed.globalMean !== 'number' ||
      typeof parsed.dispersion !== 'number' ||
      typeof parsed.competitions !== 'object'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeCardsModel(file: CardsModelFile): Promise<void> {
  await writeJsonAtomic(cardsModelPath(), file);
}
