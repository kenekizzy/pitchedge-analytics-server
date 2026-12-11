/**
 * Derives the 7 core football betting market families coherently from:
 *  - FT Dixon-Coles bivariate scoreline matrix (1X2, Double Chance, Goals O/U 0.5-4.5, BTTS)
 *  - 1H Dixon-Coles bivariate scoreline matrix (1H O/U 0.5-2.5)
 *  - Convolved Two-Sided Bookings (Total Cards) PMF (O/U 2.5-5.5)
 *  - Convolved Two-Sided Corners PMF (O/U 6.5-11.5)
 */

import { clamp, roundTo } from './math-utils';

export interface MarketOutcomeProb {
  label: string;
  probability: number;
  probability_pct: number;
  fair_odds: number | null;
}

export interface OverUnderLineProb {
  line: number;
  best_side: 'Over' | 'Under';
  best_label: string;
  best_probability: number;
  best_probability_pct: number;
  best_fair_odds: number | null;
  over: MarketOutcomeProb;
  under: MarketOutcomeProb;
}

export type MarketGroupKey =
  | 'MATCH_RESULT_1X2'
  | 'DOUBLE_CHANCE'
  | 'GOALS_OVER_UNDER'
  | 'BTTS'
  | 'FIRST_HALF_OVER_UNDER'
  | 'BOOKINGS_OVER_UNDER'
  | 'CORNERS_OVER_UNDER';

export interface MarketGroupPrediction {
  order: number;
  market_key: MarketGroupKey;
  market_name: string;
  type: 'outcomes' | 'over_under_ladder';
  expected_value: number | null;
  best_outcome: string;
  probability: number;
  probability_pct: number;
  fair_odds: number | null;
  outcomes?: MarketOutcomeProb[];
  lines?: OverUnderLineProb[];
}

export interface TopPickItem {
  rank: number;
  market_key: MarketGroupKey;
  market_name: string;
  pick_label: string;
  probability: number;
  probability_pct: number;
  fair_odds: number | null;
}

export interface ExactScorelineProb {
  score: string;
  probability_pct: number;
  fair_odds: number | null;
}

export interface MarketCalculationInput {
  homeTeam: string;
  awayTeam: string;
  ftScoreMatrix: number[][];
  h1ScoreMatrix: number[][];
  expectedTotalGoals: number;
  expectedH1Goals: number;
  expectedBookings: number;
  expectedCorners: number;
  bookingsOverLines: Array<{ line: number; overProb: number }>;
  cornersOverLines: Array<{ line: number; overProb: number }>;
}

export interface MarketCalculationOutput {
  markets: MarketGroupPrediction[];
  topPicks: TopPickItem[];
  topScorelines: ExactScorelineProb[];
}

const GOAL_LINES = [0.5, 1.5, 2.5, 3.5, 4.5] as const;
const H1_LINES = [0.5, 1.5, 2.5] as const;

function toOutcome(label: string, rawProb: number): MarketOutcomeProb {
  const p = clamp(rawProb, 0, 1);
  return {
    label,
    probability: roundTo(p, 4),
    probability_pct: roundTo(p * 100, 1),
    fair_odds: p >= 0.005 ? roundTo(1 / p, 2) : null,
  };
}

function buildOverUnderLine(
  line: number,
  rawOverProb: number,
  unitSuffix: string,
): OverUnderLineProb {
  const overP = clamp(rawOverProb, 0, 1);
  const underP = clamp(1 - overP, 0, 1);
  const over = toOutcome(`Over ${line}${unitSuffix}`, overP);
  const under = toOutcome(`Under ${line}${unitSuffix}`, underP);
  const bestIsOver = over.probability >= under.probability;
  const best = bestIsOver ? over : under;

  return {
    line,
    best_side: bestIsOver ? 'Over' : 'Under',
    best_label: best.label,
    best_probability: best.probability,
    best_probability_pct: best.probability_pct,
    best_fair_odds: best.fair_odds,
    over,
    under,
  };
}

/**
 * Selects the strongest actionable line from an Over/Under ladder for the Top Picks highlight:
 * prefers the highest-probability line in the non-trivial sweet spot (<= 88%) so extreme lines
 * like Over 0.5 Goals (94%) or Under 4.5 Goals (90%) don't drown out sharper markets.
 */
function pickFeaturedLadderLine(lines: OverUnderLineProb[]): OverUnderLineProb {
  const sweetSpot = lines.filter((l) => l.best_probability <= 0.88);
  if (sweetSpot.length > 0) {
    return [...sweetSpot].sort((a, b) => b.best_probability - a.best_probability)[0];
  }
  return [...lines].sort((a, b) => a.best_probability - b.best_probability)[0];
}

function assertMonotonicDecreasing(label: string, values: number[]): void {
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[i - 1] + 1e-5) {
      throw new Error(`Coherence violation: ${label} Over probabilities are non-monotonic`);
    }
  }
}

export function calculateMarkets(input: MarketCalculationInput): MarketCalculationOutput {
  const { homeTeam, awayTeam, ftScoreMatrix, h1ScoreMatrix } = input;
  const ftSize = ftScoreMatrix.length;

  let homeWin = 0;
  let draw = 0;
  let awayWin = 0;
  let bttsYes = 0;

  const goalOverSums = new Array<number>(GOAL_LINES.length).fill(0);
  const scorelines: Array<{ x: number; y: number; prob: number }> = [];

  for (let x = 0; x < ftSize; x++) {
    for (let y = 0; y < ftSize; y++) {
      const p = ftScoreMatrix[x][y];
      const total = x + y;

      if (x > y) homeWin += p;
      else if (x === y) draw += p;
      else awayWin += p;

      if (x >= 1 && y >= 1) bttsYes += p;

      for (let idx = 0; idx < GOAL_LINES.length; idx++) {
        if (total > GOAL_LINES[idx]) {
          goalOverSums[idx] += p;
        }
      }

      if (x <= 5 && y <= 5) {
        scorelines.push({ x, y, prob: p });
      }
    }
  }

  // First-half O/U 0.5, 1.5, 2.5
  const h1OverSums = new Array<number>(H1_LINES.length).fill(0);
  for (let x = 0; x < h1ScoreMatrix.length; x++) {
    for (let y = 0; y < h1ScoreMatrix.length; y++) {
      const p = h1ScoreMatrix[x][y];
      const total = x + y;
      for (let idx = 0; idx < H1_LINES.length; idx++) {
        if (total > H1_LINES[idx]) {
          h1OverSums[idx] += p;
        }
      }
    }
  }

  // Explicit coherence verification across all 7 market families
  const sum1x2 = homeWin + draw + awayWin;
  if (Math.abs(sum1x2 - 1.0) > 1e-3) {
    throw new Error(`Coherence violation: 1X2 sums to ${sum1x2}`);
  }
  assertMonotonicDecreasing('Goals', goalOverSums);
  assertMonotonicDecreasing('1H Goals', h1OverSums);
  assertMonotonicDecreasing(
    'Bookings',
    input.bookingsOverLines.map((l) => l.overProb),
  );
  assertMonotonicDecreasing(
    'Corners',
    input.cornersOverLines.map((l) => l.overProb),
  );

  const buildOutcomesGroup = (
    order: number,
    marketKey: MarketGroupKey,
    marketName: string,
    rawOutcomes: Array<[string, number]>,
  ): MarketGroupPrediction => {
    const outcomes = rawOutcomes
      .map(([label, prob]) => toOutcome(label, prob))
      .sort((a, b) => b.probability - a.probability);
    const best = outcomes[0];
    return {
      order,
      market_key: marketKey,
      market_name: marketName,
      type: 'outcomes',
      expected_value: null,
      best_outcome: best.label,
      probability: best.probability,
      probability_pct: best.probability_pct,
      fair_odds: best.fair_odds,
      outcomes,
    };
  };

  const buildLadderGroup = (
    order: number,
    marketKey: MarketGroupKey,
    marketName: string,
    expectedValue: number,
    lines: OverUnderLineProb[],
  ): MarketGroupPrediction => {
    const featured = pickFeaturedLadderLine(lines);
    return {
      order,
      market_key: marketKey,
      market_name: marketName,
      type: 'over_under_ladder',
      expected_value: roundTo(expectedValue, 2),
      best_outcome: featured.best_label,
      probability: featured.best_probability,
      probability_pct: featured.best_probability_pct,
      fair_odds: featured.best_fair_odds,
      lines,
    };
  };

  const goalLines = GOAL_LINES.map((line, i) =>
    buildOverUnderLine(line, goalOverSums[i], ' Goals'),
  );
  const h1Lines = H1_LINES.map((line, i) =>
    buildOverUnderLine(line, h1OverSums[i], ' 1H Goals'),
  );
  const bookingLines = input.bookingsOverLines.map(({ line, overProb }) =>
    buildOverUnderLine(line, overProb, ' Cards'),
  );
  const cornerLines = input.cornersOverLines.map(({ line, overProb }) =>
    buildOverUnderLine(line, overProb, ' Corners'),
  );

  // Ordered exactly 1..7 as requested
  const markets: MarketGroupPrediction[] = [
    buildOutcomesGroup(1, 'MATCH_RESULT_1X2', '1 X 2 (Match Result)', [
      [`${homeTeam} Win`, homeWin],
      ['Draw', draw],
      [`${awayTeam} Win`, awayWin],
    ]),
    buildOutcomesGroup(2, 'DOUBLE_CHANCE', 'Double Chance (1X / X2 / 12)', [
      [`1X (${homeTeam} or Draw)`, homeWin + draw],
      [`X2 (Draw or ${awayTeam})`, draw + awayWin],
      [`12 (${homeTeam} or ${awayTeam})`, homeWin + awayWin],
    ]),
    buildLadderGroup(
      3,
      'GOALS_OVER_UNDER',
      'Over / Under Goals',
      input.expectedTotalGoals,
      goalLines,
    ),
    buildOutcomesGroup(4, 'BTTS', 'Both Teams To Score (BTTS)', [
      ['BTTS Yes', bttsYes],
      ['BTTS No', 1 - bttsYes],
    ]),
    buildLadderGroup(
      5,
      'FIRST_HALF_OVER_UNDER',
      '1st Half Over / Under',
      input.expectedH1Goals,
      h1Lines,
    ),
    buildLadderGroup(
      6,
      'BOOKINGS_OVER_UNDER',
      'Bookings Over / Under (Total Cards)',
      input.expectedBookings,
      bookingLines,
    ),
    buildLadderGroup(
      7,
      'CORNERS_OVER_UNDER',
      'Corners Over / Under',
      input.expectedCorners,
      cornerLines,
    ),
  ];

  // Top Picks strip: best featured pick from each of the 7 market families, ranked descending
  const topPicks: TopPickItem[] = [...markets]
    .sort((a, b) => b.probability - a.probability)
    .map((m, idx) => ({
      rank: idx + 1,
      market_key: m.market_key,
      market_name: m.market_name,
      pick_label: m.best_outcome,
      probability: m.probability,
      probability_pct: m.probability_pct,
      fair_odds: m.fair_odds,
    }));

  const topScorelines: ExactScorelineProb[] = scorelines
    .sort((a, b) => b.prob - a.prob)
    .slice(0, 5)
    .map((s) => ({
      score: `${s.x}-${s.y}`,
      probability_pct: roundTo(s.prob * 100, 1),
      fair_odds: s.prob >= 0.005 ? roundTo(1 / s.prob, 2) : null,
    }));

  return { markets, topPicks, topScorelines };
}
