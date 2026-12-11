import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { TwoSidedCountModel } from '../src/predictions/models/count-prop.model';
import {
  buildDixonColesMatrix,
  computeBlendedGoalTarget,
  DixonColesModel,
} from '../src/predictions/models/dixon-coles';
import { clamp, roundTo } from '../src/predictions/models/math-utils';
import { MATCH_SELECT_COLUMNS, RawMatchRow } from '../src/predictions/predictions.service';

/**
 * Leakage-Free Walk-Forward Backtest CLI against Supabase historical data & closing MarketAvg odds.
 *
 * Usage:
 *   npm run backtest
 *   LEAGUE=E0 SEASON=2526 npm run backtest
 */

interface EvalAcc {
  y: number[];
  p: number[];
}

function logLoss(y: number[], p: number[]): number {
  let sum = 0;
  for (let i = 0; i < y.length; i++) {
    const pi = clamp(p[i], 1e-12, 1 - 1e-12);
    sum -= y[i] * Math.log(pi) + (1 - y[i]) * Math.log(1 - pi);
  }
  return sum / Math.max(y.length, 1);
}

function brier(y: number[], p: number[]): number {
  let sum = 0;
  for (let i = 0; i < y.length; i++) {
    const d = p[i] - y[i];
    sum += d * d;
  }
  return sum / Math.max(y.length, 1);
}

function ece(y: number[], p: number[], bins = 10): number {
  const n = y.length;
  if (n === 0) return 0;
  let err = 0;
  for (let b = 0; b < bins; b++) {
    const lo = b / bins;
    const hi = (b + 1) / bins;
    let cnt = 0;
    let sumY = 0;
    let sumP = 0;
    for (let i = 0; i < n; i++) {
      if (p[i] >= lo && (b < bins - 1 ? p[i] < hi : p[i] <= hi)) {
        cnt += 1;
        sumY += y[i];
        sumP += p[i];
      }
    }
    if (cnt > 0) {
      err += (cnt / n) * Math.abs(sumY / cnt - sumP / cnt);
    }
  }
  return err;
}

function rps1x2(pH: number, pD: number, outcomeIdx: number): number {
  const c1 = pH;
  const c2 = pH + pD;
  const y1 = outcomeIdx === 0 ? 1 : 0;
  const y2 = outcomeIdx <= 1 ? 1 : 0;
  return 0.5 * ((c1 - y1) ** 2 + (c2 - y2) ** 2);
}

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env');
  }

  const league = (process.env.LEAGUE || 'E0').toUpperCase();
  const season = process.env.SEASON || '2526';
  const client = createClient(url, key, { auth: { persistSession: false } });

  console.log(`\n=== Walk-Forward Backtest: League ${league} | Target Season ${season} ===`);

  // Fetch all league matches paginated (PostgREST 1000-row cap)
  const allMatches: RawMatchRow[] = [];
  for (let offset = 0; offset < 5000; offset += 1000) {
    const { data, error } = await client
      .from('matches')
      .select(MATCH_SELECT_COLUMNS)
      .eq('league_code', league)
      .not('fthg', 'is', null)
      .not('ftag', 'is', null)
      .order('match_date', { ascending: true })
      .order('match_id', { ascending: true })
      .range(offset, offset + 999);

    if (error) throw new Error(error.message);
    const chunk = (data ?? []) as unknown as RawMatchRow[];
    allMatches.push(...chunk);
    if (chunk.length < 1000) break;
  }

  const targetMatches = allMatches.filter((m) => m.season === season);
  if (targetMatches.length === 0) {
    throw new Error(`No matches found for league=${league}, season=${season}`);
  }

  // Load closing MarketAvg odds for benchmark comparison
  const targetIds = targetMatches.map((m) => m.match_id);
  const marketOddsMap = new Map<number, Record<string, number>>();
  for (let i = 0; i < targetIds.length; i += 200) {
    const { data: oddsData } = await client
      .from('match_odds')
      .select('match_id,market,line,outcome,odds')
      .in('match_id', targetIds.slice(i, i + 200))
      .eq('bookmaker', 'MarketAvg')
      .eq('timing', 'closing');

    for (const o of (oddsData ?? []) as Array<any>) {
      const rec = marketOddsMap.get(o.match_id) ?? {};
      rec[`${o.market}:${o.line}:${o.outcome}`] = Number(o.odds);
      marketOddsMap.set(o.match_id, rec);
    }
  }

  const uniqueDates = [...new Set(targetMatches.map((m) => m.match_date))].sort();
  console.log(
    `Loaded ${allMatches.length} total ${league} matches; evaluating ${targetMatches.length} matches across ${uniqueDates.length} matchdays.\n`,
  );

  const markets = [
    'HOME_WIN',
    'DRAW',
    'AWAY_WIN',
    'OVER_1_5',
    'OVER_2_5',
    'OVER_3_5',
    'BTTS',
    'CORNERS_O7_5',
    'CORNERS_O8_5',
    'CARDS_O3_5',
  ] as const;

  const modelAcc: Record<string, EvalAcc> = Object.fromEntries(
    markets.map((m) => [m, { y: [], p: [] }]),
  );
  const bookie1x2Acc: Record<string, EvalAcc> = {
    HOME_WIN: { y: [], p: [] },
    DRAW: { y: [], p: [] },
    AWAY_WIN: { y: [], p: [] },
    OVER_2_5: { y: [], p: [] },
  };
  const rpsModel: number[] = [];
  const rpsBookie: number[] = [];

  for (let dIdx = 0; dIdx < uniqueDates.length; dIdx++) {
    const day = uniqueDates[dIdx];
    const dayMs = Date.parse(`${day}T00:00:00.000Z`);
    const dayMatches = targetMatches.filter((m) => m.match_date === day);
    // Strictly prior matches (zero leakage), bounded to last 800 matches
    const prior = allMatches.filter((m) => m.match_date < day).slice(-800);
    if (prior.length < 40) continue;

    const ftInputs = prior.map((m) => {
      const daysAgo = Math.max(0, (dayMs - Date.parse(`${m.match_date}T00:00:00.000Z`)) / 86_400_000);
      const hT = computeBlendedGoalTarget({
        goals: m.fthg!,
        xg: m.hxg,
        shots: m.home_shots,
        sot: m.home_sot,
      });
      const aT = computeBlendedGoalTarget({
        goals: m.ftag!,
        xg: m.axg,
        shots: m.away_shots,
        sot: m.away_sot,
      });
      return {
        homeTeam: m.home_team,
        awayTeam: m.away_team,
        homeGoals: m.fthg!,
        awayGoals: m.ftag!,
        effHomeGoals: hT.effectiveGoals,
        effAwayGoals: aT.effectiveGoals,
        daysAgo,
      };
    });

    const ftModel = new DixonColesModel({ xi: 0.004, l2Reg: 0.1, homeBonusReg: 2.0 }).fit(ftInputs);
    const cornerModel = new TwoSidedCountModel({ xi: 0.003, l2Reg: 0.15 }).fit(
      prior.map((m) => ({
        homeTeam: m.home_team,
        awayTeam: m.away_team,
        homeCount: m.home_corners,
        awayCount: m.away_corners,
        daysAgo: Math.max(0, (dayMs - Date.parse(`${m.match_date}T00:00:00.000Z`)) / 86_400_000),
      })),
    );
    const cardModel = new TwoSidedCountModel({ xi: 0.003, l2Reg: 0.15, fallbackMean: 4.0 }).fit(
      prior.map((m) => ({
        homeTeam: m.home_team,
        awayTeam: m.away_team,
        homeCount:
          m.home_yellows !== null && m.home_reds !== null ? m.home_yellows + m.home_reds : null,
        awayCount:
          m.away_yellows !== null && m.away_reds !== null ? m.away_yellows + m.away_reds : null,
        daysAgo: Math.max(0, (dayMs - Date.parse(`${m.match_date}T00:00:00.000Z`)) / 86_400_000),
      })),
    );

    for (const m of dayMatches) {
      const exp = ftModel.predictExpectedGoals(m.home_team, m.away_team);
      const grid = buildDixonColesMatrix(exp.lambda, exp.mu, ftModel.rho, 10);

      let pH = 0;
      let pD = 0;
      let pA = 0;
      let pO15 = 0;
      let pO25 = 0;
      let pO35 = 0;
      let pBtts = 0;
      for (let x = 0; x < grid.length; x++) {
        for (let y = 0; y < grid.length; y++) {
          const p = grid[x][y];
          if (x > y) pH += p;
          else if (x === y) pD += p;
          else pA += p;
          if (x + y >= 2) pO15 += p;
          if (x + y >= 3) pO25 += p;
          if (x + y >= 4) pO35 += p;
          if (x >= 1 && y >= 1) pBtts += p;
        }
      }

      const hg = m.fthg!;
      const ag = m.ftag!;
      const tot = hg + ag;
      const outIdx = hg > ag ? 0 : hg === ag ? 1 : 2;
      rpsModel.push(rps1x2(pH, pD, outIdx));

      modelAcc.HOME_WIN.y.push(hg > ag ? 1 : 0);
      modelAcc.HOME_WIN.p.push(pH);
      modelAcc.DRAW.y.push(hg === ag ? 1 : 0);
      modelAcc.DRAW.p.push(pD);
      modelAcc.AWAY_WIN.y.push(hg < ag ? 1 : 0);
      modelAcc.AWAY_WIN.p.push(pA);
      modelAcc.OVER_1_5.y.push(tot >= 2 ? 1 : 0);
      modelAcc.OVER_1_5.p.push(pO15);
      modelAcc.OVER_2_5.y.push(tot >= 3 ? 1 : 0);
      modelAcc.OVER_2_5.p.push(pO25);
      modelAcc.OVER_3_5.y.push(tot >= 4 ? 1 : 0);
      modelAcc.OVER_3_5.p.push(pO35);
      modelAcc.BTTS.y.push(hg >= 1 && ag >= 1 ? 1 : 0);
      modelAcc.BTTS.p.push(pBtts);

      if (m.home_corners !== null && m.away_corners !== null) {
        const cPair = cornerModel.predictExpectedPair(m.home_team, m.away_team);
        const totC = m.home_corners + m.away_corners;
        modelAcc.CORNERS_O7_5.y.push(totC >= 8 ? 1 : 0);
        modelAcc.CORNERS_O7_5.p.push(
          cornerModel.predictTotalOver(cPair.homeExpected, cPair.awayExpected, 7.5),
        );
        modelAcc.CORNERS_O8_5.y.push(totC >= 9 ? 1 : 0);
        modelAcc.CORNERS_O8_5.p.push(
          cornerModel.predictTotalOver(cPair.homeExpected, cPair.awayExpected, 8.5),
        );
      }

      if (
        m.home_yellows !== null &&
        m.away_yellows !== null &&
        m.home_reds !== null &&
        m.away_reds !== null
      ) {
        const kPair = cardModel.predictExpectedPair(m.home_team, m.away_team);
        const totK = m.home_yellows + m.away_yellows + m.home_reds + m.away_reds;
        modelAcc.CARDS_O3_5.y.push(totK >= 4 ? 1 : 0);
        modelAcc.CARDS_O3_5.p.push(
          cardModel.predictTotalOver(kPair.homeExpected, kPair.awayExpected, 3.5),
        );
      }

      // Benchmark against closing MarketAvg odds
      const bm = marketOddsMap.get(m.match_id);
      if (bm) {
        const oH = bm['1x2::H'];
        const oD = bm['1x2::D'];
        const oA = bm['1x2::A'];
        if (oH > 1 && oD > 1 && oA > 1) {
          const invSum = 1 / oH + 1 / oD + 1 / oA;
          const bH = 1 / oH / invSum;
          const bD = 1 / oD / invSum;
          const bA = 1 / oA / invSum;
          bookie1x2Acc.HOME_WIN.y.push(hg > ag ? 1 : 0);
          bookie1x2Acc.HOME_WIN.p.push(bH);
          bookie1x2Acc.DRAW.y.push(hg === ag ? 1 : 0);
          bookie1x2Acc.DRAW.p.push(bD);
          bookie1x2Acc.AWAY_WIN.y.push(hg < ag ? 1 : 0);
          bookie1x2Acc.AWAY_WIN.p.push(bA);
          rpsBookie.push(rps1x2(bH, bD, outIdx));
        }
        const oOver = bm['over_under:2.5:over'];
        const oUnder = bm['over_under:2.5:under'];
        if (oOver > 1 && oUnder > 1) {
          const invSum = 1 / oOver + 1 / oUnder;
          bookie1x2Acc.OVER_2_5.y.push(tot >= 3 ? 1 : 0);
          bookie1x2Acc.OVER_2_5.p.push(1 / oOver / invSum);
        }
      }
    }
  }

  console.table(
    markets.map((m) => {
      const a = modelAcc[m];
      const b = bookie1x2Acc[m];
      return {
        Market: m,
        N: a.y.length,
        'Model LogLoss': a.y.length ? roundTo(logLoss(a.y, a.p), 4) : null,
        'Model Brier': a.y.length ? roundTo(brier(a.y, a.p), 4) : null,
        'Model ECE': a.y.length ? roundTo(ece(a.y, a.p), 4) : null,
        'MarketAvg LogLoss': b && b.y.length ? roundTo(logLoss(b.y, b.p), 4) : '-',
        'MarketAvg Brier': b && b.y.length ? roundTo(brier(b.y, b.p), 4) : '-',
      };
    }),
  );

  const avg = (arr: number[]) =>
    arr.length ? roundTo(arr.reduce((a, b) => a + b, 0) / arr.length, 4) : null;
  console.log(`1X2 Ranked Probability Score (RPS): Model = ${avg(rpsModel)} | MarketAvg Closing = ${avg(rpsBookie)}`);
}

main().catch((err) => {
  console.error('Backtest failed:', err);
  process.exit(1);
});
