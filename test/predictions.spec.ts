import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { CoachesService, computeCoachMultipliers } from '../src/fixtures/coaches.service';
import { FixturesService } from '../src/fixtures/fixtures.service';
import { buildTeamInjuryReport, InjuriesService } from '../src/fixtures/injuries.service';
import {
  cameronTrivediTest,
  CountMatchInput,
  CountPropModel,
  TwoSidedCountModel,
} from '../src/predictions/models/count-prop.model';
import {
  computeBlendedGoalTarget,
  DixonColesMatchInput,
  DixonColesModel,
} from '../src/predictions/models/dixon-coles';
import { calculateMarkets } from '../src/predictions/models/market-calculator';
import { evaluateRivalry } from '../src/predictions/models/rivalry';
import { SupabaseService } from '../src/supabase/supabase.service';

/** Deterministic PRNG for reproducible statistical tests */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function samplePoisson(lambda: number, rand: () => number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rand();
  } while (p > L);
  return k - 1;
}

function buildSyntheticFixtures() {
  const rand = mulberry32(2026);
  const teams = ['Arsenal', 'Liverpool', 'Man City', 'Chelsea', 'Tottenham', 'Newcastle'];
  const strength: Record<string, number> = {
    Arsenal: 1.9,
    Liverpool: 1.7,
    'Man City': 1.8,
    Chelsea: 1.3,
    Tottenham: 1.2,
    Newcastle: 1.1,
  };

  const rows: Array<Record<string, any>> = [];
  let matchId = 1;
  const startMs = Date.parse('2024-08-15T00:00:00.000Z');

  for (let round = 0; round < 6; round++) {
    for (const h of teams) {
      for (const a of teams) {
        if (h === a) continue;
        const fthg = samplePoisson(strength[h] * 1.05, rand);
        const ftag = samplePoisson(strength[a] * 0.8, rand);
        const hthg = Math.min(fthg, samplePoisson(fthg * 0.45 + 0.1, rand));
        const htag = Math.min(ftag, samplePoisson(ftag * 0.45 + 0.1, rand));
        const homeCorners = 3 + samplePoisson(3.2, rand);
        const awayCorners = 2 + samplePoisson(2.4, rand);
        const homeYellows = samplePoisson(1.8, rand);
        const awayYellows = samplePoisson(2.1, rand);
        const dateStr = new Date(startMs + matchId * 3 * 86_400_000).toISOString().slice(0, 10);

        rows.push({
          match_id: matchId,
          league_code: 'E0',
          season: '2526',
          match_date: dateStr,
          home_team: h,
          away_team: a,
          referee: matchId % 3 === 0 ? 'M Oliver' : 'A Taylor',
          fthg,
          ftag,
          ftr: fthg > ftag ? 'H' : fthg < ftag ? 'A' : 'D',
          hthg,
          htag,
          hxg: null,
          axg: null,
          home_shots: 8 + samplePoisson(5, rand),
          away_shots: 6 + samplePoisson(4, rand),
          home_sot: 2 + samplePoisson(3, rand),
          away_sot: 1 + samplePoisson(2.5, rand),
          home_fouls: 8 + samplePoisson(3, rand),
          away_fouls: 9 + samplePoisson(3, rand),
          home_corners: homeCorners,
          away_corners: awayCorners,
          home_yellows: homeYellows,
          away_yellows: awayYellows,
          home_reds: 0,
          away_reds: rand() < 0.08 ? 1 : 0,
        });
        matchId += 1;
      }
    }
  }
  return rows;
}

describe('Real-Time Statistical Models (TypeScript port of worker.zip)', () => {
  const fixtures = buildSyntheticFixtures();

  it('fits Dixon-Coles with identifiability sum(alpha) == 0 and valid bounds', () => {
    const inputs: DixonColesMatchInput[] = fixtures.map((f, idx) => ({
      homeTeam: f.home_team,
      awayTeam: f.away_team,
      homeGoals: f.fthg,
      awayGoals: f.ftag,
      daysAgo: (fixtures.length - idx) * 2,
    }));

    const model = new DixonColesModel({ xi: 0.0035, l2Reg: 0.15 }).fit(inputs);
    expect(model.isFitted).toBe(true);

    const alphaSum = model.alpha.reduce((acc, v) => acc + v, 0);
    expect(Math.abs(alphaSum)).toBeLessThan(1e-6);
    expect(model.gamma).toBeGreaterThanOrEqual(0);
    expect(model.gamma).toBeLessThanOrEqual(1);
    expect(model.rho).toBeGreaterThanOrEqual(-0.2);
    expect(model.rho).toBeLessThanOrEqual(0.2);

    const grid = model.predictScoreMatrix('Arsenal', 'Newcastle');
    const sum = grid.flat().reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 1.0)).toBeLessThan(1e-6);

    const strongVsWeak = model.predictExpectedGoals('Arsenal', 'Newcastle');
    expect(strongVsWeak.lambda).toBeGreaterThan(strongVsWeak.mu);
  });

  it('cameronTrivediTest handles small samples cleanly and distinguishes Poisson vs NB2', () => {
    // Regression check for worker.zip 3-tuple vs 4-tuple bug on n < 10
    const tiny = cameronTrivediTest(new Float64Array([5, 6, 7]), new Float64Array([6, 6, 6]));
    expect(tiny.isOverdispersed).toBe(false);
    expect(typeof tiny.pValue).toBe('number');

    const rand = mulberry32(99);
    const n = 250;
    const mu = new Float64Array(n).fill(8.0);
    const yPois = new Float64Array(n);
    for (let i = 0; i < n; i++) yPois[i] = samplePoisson(8.0, rand);
    const resPois = cameronTrivediTest(yPois, mu);
    expect(resPois.isOverdispersed).toBe(false);

    // Overdispersed mixture of Poissons (Gamma-Poisson = Negative Binomial)
    const yNb = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const rate = i % 2 === 0 ? 3.5 : 12.5;
      yNb[i] = samplePoisson(rate, rand);
    }
    const resNb = cameronTrivediTest(yNb, mu);
    expect(resNb.isOverdispersed).toBe(true);
    expect(resNb.alphaHat).toBeGreaterThan(0);
  });

  it('fits CountPropModel cleanly with nulls excluded and monotonic Over probabilities', () => {
    const inputs: CountMatchInput[] = fixtures.map((f, idx) => ({
      homeTeam: f.home_team,
      awayTeam: f.away_team,
      count: idx % 10 === 0 ? null : f.home_corners + f.away_corners,
      daysAgo: (fixtures.length - idx) * 2,
    }));

    const model = new CountPropModel({ xi: 0.0035, fallbackMean: 9.5 }).fit(inputs);
    expect(model.isFitted).toBe(true);
    const exp = model.predictExpected('Arsenal', 'Liverpool');
    expect(exp).toBeGreaterThan(5);
    expect(exp).toBeLessThan(16);

    const p75 = model.predictOver('Arsenal', 'Liverpool', 7.5);
    const p85 = model.predictOver('Arsenal', 'Liverpool', 8.5);
    const p95 = model.predictOver('Arsenal', 'Liverpool', 9.5);
    expect(p75).toBeGreaterThanOrEqual(p85);
    expect(p85).toBeGreaterThanOrEqual(p95);
  });

  it('derives the 7 grouped markets with full O/U ladders and coherent top picks', () => {
    const ftInputs: DixonColesMatchInput[] = fixtures.map((f, idx) => ({
      homeTeam: f.home_team,
      awayTeam: f.away_team,
      homeGoals: f.fthg,
      awayGoals: f.ftag,
      daysAgo: (fixtures.length - idx) * 2,
    }));
    const h1Inputs: DixonColesMatchInput[] = fixtures.map((f, idx) => ({
      homeTeam: f.home_team,
      awayTeam: f.away_team,
      homeGoals: f.hthg,
      awayGoals: f.htag,
      daysAgo: (fixtures.length - idx) * 2,
    }));

    const ftModel = new DixonColesModel().fit(ftInputs);
    const h1Model = new DixonColesModel({ maxGoals: 6 }).fit(h1Inputs);

    const { markets, topPicks, topScorelines } = calculateMarkets({
      homeTeam: 'Arsenal',
      awayTeam: 'Liverpool',
      ftScoreMatrix: ftModel.predictScoreMatrix('Arsenal', 'Liverpool'),
      h1ScoreMatrix: h1Model.predictScoreMatrix('Arsenal', 'Liverpool'),
      expectedTotalGoals: 2.8,
      expectedH1Goals: 1.2,
      expectedBookings: 4.1,
      expectedCorners: 9.8,
      bookingsOverLines: [
        { line: 2.5, overProb: 0.78 },
        { line: 3.5, overProb: 0.61 },
        { line: 4.5, overProb: 0.42 },
        { line: 5.5, overProb: 0.25 },
      ],
      cornersOverLines: [
        { line: 6.5, overProb: 0.86 },
        { line: 7.5, overProb: 0.75 },
        { line: 8.5, overProb: 0.62 },
        { line: 9.5, overProb: 0.49 },
        { line: 10.5, overProb: 0.36 },
        { line: 11.5, overProb: 0.24 },
      ],
    });

    expect(markets).toHaveLength(7);
    expect(topPicks).toHaveLength(7);
    expect(topScorelines).toHaveLength(5);

    expect(markets.map((m) => m.market_key)).toEqual([
      'MATCH_RESULT_1X2',
      'DOUBLE_CHANCE',
      'GOALS_OVER_UNDER',
      'BTTS',
      'FIRST_HALF_OVER_UNDER',
      'BOOKINGS_OVER_UNDER',
      'CORNERS_OVER_UNDER',
    ]);

    expect(markets.find((m) => m.market_key === 'GOALS_OVER_UNDER')?.lines).toHaveLength(5);
    expect(markets.find((m) => m.market_key === 'FIRST_HALF_OVER_UNDER')?.lines).toHaveLength(3);
    expect(markets.find((m) => m.market_key === 'BOOKINGS_OVER_UNDER')?.lines).toHaveLength(4);
    expect(markets.find((m) => m.market_key === 'CORNERS_OVER_UNDER')?.lines).toHaveLength(6);

    // Top picks ranked descending by probability
    for (let i = 0; i < topPicks.length; i++) {
      expect(topPicks[i].rank).toBe(i + 1);
      if (i > 0) {
        expect(topPicks[i - 1].probability).toBeGreaterThanOrEqual(topPicks[i].probability);
      }
    }

    // 1X2 sums to 100%
    const m1x2 = markets.find((m) => m.market_key === 'MATCH_RESULT_1X2')!;
    const sum1x2 = (m1x2.outcomes ?? []).reduce((acc, o) => acc + o.probability, 0);
    expect(Math.abs(sum1x2 - 1.0)).toBeLessThan(1e-2);
  });

  it('blends xG/shots targets, fits TwoSidedCountModel with convolution, and scores injury impacts', () => {
    const xgTarget = computeBlendedGoalTarget({ goals: 1, xg: 2.5, shots: 14, sot: 6 });
    expect(xgTarget.usedXg).toBe(true);
    expect(xgTarget.effectiveGoals).toBeGreaterThan(1.5);

    const shotTarget = computeBlendedGoalTarget({ goals: 0, xg: null, shots: 18, sot: 7 });
    expect(shotTarget.usedShotProxy).toBe(true);
    expect(shotTarget.effectiveGoals).toBeGreaterThan(0.5);

    const twoSided = new TwoSidedCountModel({ xi: 0.003 }).fit(
      fixtures.map((f, idx) => ({
        homeTeam: f.home_team,
        awayTeam: f.away_team,
        homeCount: f.home_corners,
        awayCount: f.away_corners,
        daysAgo: (fixtures.length - idx) * 2,
      })),
    );
    const pair = twoSided.predictExpectedPair('Arsenal', 'Liverpool');
    expect(pair.totalExpected).toBeGreaterThan(5);
    const o75 = twoSided.predictTotalOver(pair.homeExpected, pair.awayExpected, 7.5);
    const o85 = twoSided.predictTotalOver(pair.homeExpected, pair.awayExpected, 8.5);
    const o95 = twoSided.predictTotalOver(pair.homeExpected, pair.awayExpected, 9.5);
    expect(o75).toBeGreaterThanOrEqual(o85);
    expect(o85).toBeGreaterThanOrEqual(o95);

    const inj = buildTeamInjuryReport('Arsenal', [
      { player: 'B. Saka', position: 'RW', status: 'Out', detail: 'Hamstring', severity: 1.0 },
      { player: 'W. Saliba', position: 'CB', status: 'Out', detail: 'Ankle', severity: 1.0 },
    ]);
    expect(inj.out_count).toBe(2);
    expect(inj.attack_multiplier).toBeLessThan(1.0);
    expect(inj.attack_multiplier).toBeGreaterThanOrEqual(0.88);
    expect(inj.defense_vulnerability_multiplier).toBeGreaterThan(1.0);
    expect(inj.defense_vulnerability_multiplier).toBeLessThanOrEqual(1.12);
  });

  it('evaluates Top 10 UEFA rivalries and computes bounded coach H2H multipliers', () => {
    const nld = evaluateRivalry({
      homeTeam: 'Arsenal',
      awayTeam: 'Tottenham',
      h2hMeetings: 6,
      h2hAvgCards: 5.5,
      leagueAvgCards: 4.0,
    });
    expect(nld.is_rivalry).toBe(true);
    expect(nld.name).toBe('North London Derby');
    expect(nld.tier).toBe('fierce');
    expect(nld.adjustments.cards_multiplier).toBeGreaterThan(1.1);
    expect(nld.adjustments.parity_compression).toBeGreaterThan(0);

    const heated = evaluateRivalry({
      homeTeam: 'Bournemouth',
      awayTeam: 'Fulham',
      h2hMeetings: 6,
      h2hAvgCards: 6.2,
      leagueAvgCards: 4.0,
    });
    expect(heated.is_rivalry).toBe(true);
    expect(heated.source).toBe('h2h_card_intensity');

    const calm = evaluateRivalry({
      homeTeam: 'Bournemouth',
      awayTeam: 'Fulham',
      h2hMeetings: 6,
      h2hAvgCards: 3.5,
      leagueAvgCards: 4.0,
    });
    expect(calm.is_rivalry).toBe(false);

    const dominant = computeCoachMultipliers(8, 2, 1);
    expect(dominant.homeMultiplier).toBeGreaterThan(1.0);
    expect(dominant.homeMultiplier).toBeLessThanOrEqual(1.07);
    expect(dominant.awayMultiplier).toBeLessThan(1.0);
    expect(dominant.awayMultiplier).toBeGreaterThanOrEqual(0.93);

    const coachSvc = new CoachesService();
    const report = coachSvc.evaluateCoachH2H({
      homeTeam: 'Arsenal',
      awayTeam: 'Man City',
      homeCoach: {
        name: 'Mikel Arteta',
        team: 'Arsenal',
        since: '2019-12-20',
        source: 'coach_registry',
        stints: [{ team: 'Arsenal', from: '2019-12-20', to: null }],
      },
      awayCoach: {
        name: 'Pep Guardiola',
        team: 'Man City',
        since: '2016-07-01',
        source: 'coach_registry',
        stints: [{ team: 'Man City', from: '2016-07-01', to: null }],
      },
      h2hMatches: fixtures as any,
    });
    expect(report.source).toBe('tenure_matched_db');
    expect(report.meetings).toBeGreaterThan(0);
  });
});

describe('GET /predictions HTTP E2E (Read-Only, Last 40 + H2H)', () => {
  let app: INestApplication;
  const fixtures = buildSyntheticFixtures();
  const writeSpy = jest.fn();

  function createReadOnlyMockSupabase() {
    const makeBuilder = () => {
      let orExpr = '';
      let leagueFilter: string | null = null;
      let ltDate: string | null = null;
      let limitVal = 1000;

      const builder: any = {
        select() {
          return builder;
        },
        insert() {
          writeSpy('insert');
          return builder;
        },
        update() {
          writeSpy('update');
          return builder;
        },
        upsert() {
          writeSpy('upsert');
          return builder;
        },
        or(expr: string) {
          orExpr = expr;
          return builder;
        },
        not() {
          return builder;
        },
        eq(col: string, val: string) {
          if (col === 'league_code') leagueFilter = val;
          return builder;
        },
        lt(col: string, val: string) {
          if (col === 'match_date') ltDate = val;
          return builder;
        },
        order() {
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        then(resolve: (val: any) => void) {
          let filtered = [...fixtures];
          if (leagueFilter) {
            filtered = filtered.filter((r) => r.league_code === leagueFilter);
          }
          if (ltDate) {
            filtered = filtered.filter((r) => r.match_date < ltDate!);
          }

          // Parse team filter from PostgREST .or(...) expressions
          const h2hMatch = orExpr.match(
            /and\(home_team\.ilike\.([^,]+),away_team\.ilike\.([^)]+)\)/,
          );
          if (h2hMatch) {
            const a = h2hMatch[1].toLowerCase();
            const b = h2hMatch[2].toLowerCase();
            filtered = filtered.filter(
              (r) =>
                (r.home_team.toLowerCase() === a && r.away_team.toLowerCase() === b) ||
                (r.home_team.toLowerCase() === b && r.away_team.toLowerCase() === a),
            );
          } else {
            const singleMatch = orExpr.match(/home_team\.ilike\.([^,]+),away_team\.ilike\.(.+)/);
            if (singleMatch) {
              const t = singleMatch[1].toLowerCase();
              filtered = filtered.filter(
                (r) => r.home_team.toLowerCase() === t || r.away_team.toLowerCase() === t,
              );
            }
          }

          filtered.sort((a, b) => b.match_date.localeCompare(a.match_date));
          return resolve({ data: filtered.slice(0, limitVal), error: null });
        },
      };
      return builder;
    };

    return {
      from: () => makeBuilder(),
    };
  }

  beforeAll(async () => {
    process.env.DISABLE_SCHEDULER = 'true';
    const mockClient = createReadOnlyMockSupabase();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SupabaseService)
      .useValue({
        isConfigured: () => true,
        getClient: () => mockClient,
      })
      .overrideProvider(InjuriesService)
      .useValue({
        getMatchEnrichment: async ({ homeTeam, awayTeam }: any) => ({
          source: 'espn_summary',
          home_injuries: buildTeamInjuryReport(homeTeam, [
            { player: 'Star Striker', position: 'FW', status: 'Out', detail: 'Knee', severity: 1.0 },
          ]),
          away_injuries: buildTeamInjuryReport(awayTeam, []),
          market_odds: {
            provider: 'ESPN Bet',
            home_win_pct: 48.0,
            draw_pct: 26.0,
            away_win_pct: 26.0,
            over_2_5_pct: 55.0,
            under_2_5_pct: 45.0,
          },
        }),
        getTeamInjuryFromLeague: async (_lg: string, team: string) =>
          buildTeamInjuryReport(team, []),
      })
      .overrideProvider(FixturesService)
      .useValue({
        getUpcomingFixtures: async () => ({
          window_days: 7,
          date_range: { from: '20261210', to: '20261217' },
          cached: false,
          count: 3,
          warnings: [],
          fixtures: [
            {
              espn_event_id: 'ev-sat-1',
              league_code: 'E0',
              league_name: 'ENG-Premier League',
              country: 'England',
              category: 'top_league',
              is_european: false,
              is_cup: false,
              kickoff_utc: '2026-12-12T15:00:00Z',
              status: 'scheduled',
              status_detail: 'Sat 3:00 PM',
              venue: 'Emirates Stadium',
              home_team: {
                display_name: 'Arsenal',
                short_name: 'Arsenal',
                db_name: 'Arsenal',
                logo_url: null,
                db_matched: true,
              },
              away_team: {
                display_name: 'Newcastle',
                short_name: 'Newcastle',
                db_name: 'Newcastle',
                logo_url: null,
                db_matched: true,
              },
            },
            {
              espn_event_id: 'ev-sat-2',
              league_code: 'E0',
              league_name: 'ENG-Premier League',
              country: 'England',
              category: 'top_league',
              is_european: false,
              is_cup: false,
              kickoff_utc: '2026-12-12T17:30:00Z',
              status: 'scheduled',
              status_detail: 'Sat 5:30 PM',
              venue: 'Anfield',
              home_team: {
                display_name: 'Liverpool',
                short_name: 'Liverpool',
                db_name: 'Liverpool',
                logo_url: null,
                db_matched: true,
              },
              away_team: {
                display_name: 'Chelsea',
                short_name: 'Chelsea',
                db_name: 'Chelsea',
                logo_url: null,
                db_matched: true,
              },
            },
            {
              espn_event_id: 'ev-sun-1',
              league_code: 'E0',
              league_name: 'ENG-Premier League',
              country: 'England',
              category: 'top_league',
              is_european: false,
              is_cup: false,
              kickoff_utc: '2026-12-13T16:30:00Z',
              status: 'scheduled',
              status_detail: 'Sun 4:30 PM',
              venue: 'Etihad Stadium',
              home_team: {
                display_name: 'Man City',
                short_name: 'Man City',
                db_name: 'Man City',
                logo_url: null,
                db_matched: true,
              },
              away_team: {
                display_name: 'Tottenham',
                short_name: 'Spurs',
                db_name: 'Tottenham',
                logo_url: null,
                db_matched: true,
              },
            },
          ],
        }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    writeSpy.mockClear();
  });

  it('returns Top 15 ranked markets in real time using last 40 + H2H without DB writes', async () => {
    const res = await request(app.getHttpServer())
      .get('/predictions?home_team=arsenal&away_team=liverpool&include_score_matrix=true')
      .expect(200);

    expect(writeSpy).not.toHaveBeenCalled();
    expect(res.body.matchup.home_team).toBe('Arsenal');
    expect(res.body.matchup.away_team).toBe('Liverpool');
    expect(res.body.matchup.cross_league).toBe(false);

    expect(res.body.data_scope.last_n_per_team).toBe(40);
    expect(res.body.data_scope.home_recent_matches).toBe(40);
    expect(res.body.data_scope.away_recent_matches).toBe(40);
    expect(res.body.data_scope.h2h_matches).toBeGreaterThan(0);

    expect(res.body.markets).toHaveLength(7);
    expect(res.body.top_picks).toHaveLength(7);
    const keys = res.body.markets.map((m: any) => m.market_key);
    expect(keys).toEqual([
      'MATCH_RESULT_1X2',
      'DOUBLE_CHANCE',
      'GOALS_OVER_UNDER',
      'BTTS',
      'FIRST_HALF_OVER_UNDER',
      'BOOKINGS_OVER_UNDER',
      'CORNERS_OVER_UNDER',
    ]);
    expect(res.body.markets[2].lines.map((l: any) => l.line)).toEqual([0.5, 1.5, 2.5, 3.5, 4.5]);
    expect(res.body.markets[4].lines.map((l: any) => l.line)).toEqual([0.5, 1.5, 2.5]);
    expect(res.body.markets[5].lines.map((l: any) => l.line)).toEqual([2.5, 3.5, 4.5, 5.5]);
    expect(res.body.markets[6].lines.map((l: any) => l.line)).toEqual([
      6.5, 7.5, 8.5, 9.5, 10.5, 11.5,
    ]);

    expect(res.body.top_scorelines).toHaveLength(5);
    expect(res.body.score_matrix).toHaveLength(6);
    expect(res.body.injuries.home.out_count).toBe(1);
    expect(res.body.coach_h2h.home_coach.name).toBe('Mikel Arteta');
    expect(res.body.coach_h2h.away_coach.name).toBe('Arne Slot');
    expect(res.body.coach_h2h.meetings).toBeGreaterThan(0);
    expect(res.body.rivalry.is_rivalry).toBe(false);
    expect(res.body.market_odds_comparison.provider).toBe('ESPN Bet');
    expect(res.body.model_diagnostics.full_league_graph).toBe(true);
    expect(res.body.model_diagnostics.shot_proxy_matches_used).toBeGreaterThan(0);
    expect(res.body.model_diagnostics.is_sufficient_data).toBe(true);
    expect(res.body.model_diagnostics.compute_time_ms).toBeLessThan(2000);

    // Derby + explicit coach H2H override test
    const derby = await request(app.getHttpServer())
      .get(
        '/predictions?home_team=Arsenal&away_team=Tottenham&coach_h2h_home_wins=6&coach_h2h_draws=2&coach_h2h_away_wins=1',
      )
      .expect(200);
    expect(derby.body.rivalry.is_rivalry).toBe(true);
    expect(derby.body.rivalry.name).toBe('North London Derby');
    expect(derby.body.coach_h2h.source).toBe('manual_override');
    expect(derby.body.coach_h2h.home_coach_wins).toBe(6);
    expect(derby.body.coach_h2h.home_goal_multiplier).toBeGreaterThan(1.0);
  });

  it('respects as_of date cutoff and enforces 400 / 404 validation', async () => {
    const res = await request(app.getHttpServer())
      .get('/predictions?home_team=Arsenal&away_team=Liverpool&as_of=2025-06-01')
      .expect(200);
    expect(res.body.matchup.as_of).toBe('2025-06-01');
    expect(res.body.data_scope.home_recent_matches).toBeLessThan(40);

    await request(app.getHttpServer()).get('/predictions?home_team=Arsenal').expect(400);
    await request(app.getHttpServer())
      .get('/predictions?home_team=Arsenal&away_team=Arsenal')
      .expect(400);
    await request(app.getHttpServer())
      .get('/predictions?home_team=Arsenal&away_team=Liverpool&as_of=not-a-date')
      .expect(400);
    await request(app.getHttpServer())
      .get('/predictions?home_team=Arsenal&away_team=Liverpool&last_n=5')
      .expect(400);
    await request(app.getHttpServer())
      .get('/predictions?home_team=UnknownFC&away_team=Liverpool')
      .expect(404);
  });

  it('GET /predictions/daily-top returns ranked daily top picks, supports filters & caching, and performs zero DB writes', async () => {
    const res = await request(app.getHttpServer())
      .get('/predictions/daily-top?days=7&limit=10&mode=actionable')
      .expect(200);

    expect(writeSpy).not.toHaveBeenCalled();
    expect(res.body.cached).toBe(false);
    expect(res.body.total_fixtures_scanned).toBe(3);
    expect(res.body.days).toHaveLength(2);
    expect(res.body.days[0].date).toBe('2026-12-12');
    expect(res.body.days[0].top_picks).toHaveLength(2);
    expect(res.body.days[0].top_picks[0].rank).toBe(1);
    expect(res.body.days[0].top_picks[0].probability).toBeGreaterThanOrEqual(
      res.body.days[0].top_picks[1].probability,
    );
    expect(res.body.days[1].date).toBe('2026-12-13');
    expect(res.body.days[1].top_picks).toHaveLength(1);

    // Second identical call returns cached result
    const cached = await request(app.getHttpServer())
      .get('/predictions/daily-top?days=7&limit=10&mode=actionable')
      .expect(200);
    expect(cached.body.cached).toBe(true);

    // Market family filter
    const cornersOnly = await request(app.getHttpServer())
      .get('/predictions/daily-top?days=7&market=CORNERS_OVER_UNDER')
      .expect(200);
    expect(cornersOnly.body.days[0].top_picks[0].market_key).toBe('CORNERS_OVER_UNDER');

    // Validation checks
    await request(app.getHttpServer()).get('/predictions/daily-top?mode=invalid').expect(400);
    await request(app.getHttpServer()).get('/predictions/daily-top?market=BAD_MKT').expect(400);
  });

  it('GET /predictions supports domestic cup competition mode (ENG_FA / ENG_EFL) without filtering domestic matches by cup code', async () => {
    const res = await request(app.getHttpServer())
      .get('/predictions?home_team=Arsenal&away_team=Liverpool&league=ENG_FA&include_injuries=false')
      .expect(200);

    expect(writeSpy).not.toHaveBeenCalled();
    expect(res.body.matchup.competition).toBe('ENG_FA');
    expect(res.body.matchup.is_cup).toBe(true);
    expect(res.body.matchup.is_domestic_cup).toBe(true);
    expect(res.body.data_scope.home_recent_matches).toBe(40);
    expect(
      (res.body.model_diagnostics.warnings as string[]).some((w) =>
        w.includes('Domestic cup (ENG_FA)'),
      ),
    ).toBe(true);
  });
});
