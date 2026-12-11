import * as fs from 'fs';
import * as path from 'path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { SupabaseService } from '../src/supabase/supabase.service';
import { parseFootballDataCsv, parseFdDate } from '../src/sync/football-data.parser';

const SAMPLE_CSV = `Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HTHG,HTAG,HTR,Referee,HxG,AxG,HS,AS,HST,AST,HF,AF,HC,AC,HY,AY,HR,AR,B365H,B365D,B365A,AvgH,AvgD,AvgA,AvgCH,AvgCD,AvgCA,Avg>2.5,Avg<2.5,AvgC>2.5,AvgC<2.5,AHh,B365AHH,B365AHA
E0,15/08/2025,20:00,Liverpool,Bournemouth,4,2,H,1,0,H,A Taylor,2.45,0.92,19,10,10,3,7,10,6,7,1,2,0,0,1.3,6,8.5,1.31,5.96,8.31,1.29,6.02,8.68,1.35,3.13,1.36,3.05,-1.5,1.83,2.03
E0,21/08/2026,20:00,Arsenal,Liverpool,2,2,D,1,2,A,M Oliver,1.88,1.95,15,14,6,5,10,11,8,5,2,3,1,0,2.1,3.5,3.4,2.12,3.55,3.38,2.08,3.6,3.45,1.72,2.12,1.7,2.15,-0.25,1.9,1.95`;

describe('Football-Data.co.uk TypeScript Parser', () => {
  it('parses dates cleanly across formats', () => {
    expect(parseFdDate('15/08/2025')).toBe('2025-08-15');
    expect(parseFdDate('5/8/26')).toBe('2026-08-05');
    expect(parseFdDate('2026-12-07')).toBe('2026-12-07');
    expect(parseFdDate('')).toBeNull();
  });

  it('derives all betting markets and normalized odds from CSV', () => {
    const bundles = parseFootballDataCsv(SAMPLE_CSV, 'E0', '2526');
    expect(bundles).toHaveLength(2);

    const first = bundles[0];
    expect(first.match.home_team).toBe('Liverpool');
    expect(first.match.hxg).toBe(2.45);
    expect(first.markets.total_goals).toBe(6);
    expect(first.markets.over_4_5).toBe(true);
    expect(first.markets.btts).toBe(true);
    expect(first.markets.h1_goals).toBe(1);
    expect(first.markets.h2_goals).toBe(5);
    expect(first.markets.h2_result).toBe('H');
    expect(first.markets.ht_ft).toBe('H/H');
    expect(first.markets.home_win_o2_5).toBe(true);
    expect(first.markets.home_win_btts).toBe(true);
    expect(first.markets.home_clean_sheet).toBe(false);
    expect(first.markets.goals_odd).toBe(false);
    expect(first.markets.winning_margin).toBe(2);
    expect(first.markets.total_corners).toBe(13);
    expect(first.markets.corner_diff_home).toBe(-1);
    expect(first.markets.total_cards).toBe(3);
    expect(first.markets.booking_points).toBe(30);
    expect(first.markets.has_red_card).toBe(false);
    expect(first.odds.length).toBeGreaterThanOrEqual(15);

    const second = bundles[1];
    expect(second.markets.ht_ft).toBe('A/D');
    expect(second.markets.h2_result).toBe('H');
    expect(second.markets.has_red_card).toBe(true);
    expect(second.markets.booking_points).toBe(75);
  });

  it('parses the real cached 2025/26 EPL CSV cleanly if present', () => {
    const realCsv = path.resolve('/home/antigravity/football_data/data/football_data_uk/2526_E0.csv');
    if (!fs.existsSync(realCsv)) return;
    const text = fs.readFileSync(realCsv, 'utf8');
    const bundles = parseFootballDataCsv(text, 'E0', '2526');
    expect(bundles).toHaveLength(380);
    expect(bundles.every((b) => b.markets.total_corners !== null)).toBe(true);
  });
});

/** Lightweight chainable Supabase mock for HTTP E2E tests without live credentials */
function createMockSupabaseClient() {
  const flatMatches = [
    {
      match_id: 101,
      league_code: 'E0',
      league_name: 'ENG-Premier League',
      country: 'England',
      season: '2526',
      match_date: '2025-08-15',
      home_team: 'Arsenal',
      away_team: 'Liverpool',
      fthg: 2,
      ftag: 1,
      ftr: 'H',
      hthg: 1,
      htag: 0,
      htr: 'H',
      home_shots: 14,
      away_shots: 10,
      home_sot: 6,
      away_sot: 4,
      home_corners: 8,
      away_corners: 5,
      home_yellows: 2,
      away_yellows: 3,
      home_reds: 0,
      away_reds: 0,
      total_goals: 3,
      over_1_5: true,
      over_2_5: true,
      over_3_5: false,
      btts: true,
      h1_over_0_5: true,
      total_corners: 13,
      total_yellows: 5,
      total_cards: 5,
      has_red_card: false,
      avg_close_h: 2.1,
      avg_close_o25: 1.72,
    },
  ];

  const oddsRows = [
    {
      source: 'football_data_uk',
      bookmaker: 'MarketAvg',
      market: '1x2',
      period: 'full_time',
      timing: 'closing',
      line: '',
      outcome: 'H',
      odds: 2.1,
    },
  ];

  const syncRuns = [
    {
      run_id: 1,
      trigger_type: 'weekly_schedule',
      leagues: ['E0'],
      seasons: ['2627'],
      status: 'completed',
      matches_synced: 140,
      odds_synced: 6200,
      elapsed_sec: 1.2,
    },
  ];

  const makeBuilder = (table: string) => {
    let isHead = false;
    let matchIdFilter: number | null = null;
    const builder: any = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) isHead = true;
        return builder;
      },
      insert() {
        return builder;
      },
      update() {
        return builder;
      },
      upsert() {
        return builder;
      },
      eq(col: string, val: any) {
        if (col === 'match_id') matchIdFilter = Number(val);
        return builder;
      },
      in() {
        return builder;
      },
      ilike() {
        return builder;
      },
      or() {
        return builder;
      },
      gte() {
        return builder;
      },
      lte() {
        return builder;
      },
      order() {
        return builder;
      },
      range() {
        return builder;
      },
      limit() {
        return builder;
      },
      single: async () => ({ data: { run_id: 2 }, error: null }),
      maybeSingle: async () => {
        if (table === 'matches') {
          if (matchIdFilter !== null && matchIdFilter !== 101) {
            return { data: null, error: null };
          }
          return { data: flatMatches[0], error: null };
        }
        if (table === 'match_markets') {
          return { data: { match_id: 101, btts: true, total_corners: 13 }, error: null };
        }
        return { data: null, error: null };
      },
      then(resolve: (value: any) => void) {
        if (isHead) {
          const map: Record<string, number> = {
            leagues: 10,
            matches: 17692,
            match_odds: 950416,
            sync_runs: 1,
          };
          return resolve({ count: map[table] ?? 0, data: null, error: null });
        }
        if (table === 'v_matches_flat') {
          return resolve({ data: flatMatches, count: flatMatches.length, error: null });
        }
        if (table === 'match_odds') {
          return resolve({ data: oddsRows, count: oddsRows.length, error: null });
        }
        if (table === 'sync_runs') {
          return resolve({ data: syncRuns, count: syncRuns.length, error: null });
        }
        return resolve({ data: [], count: 0, error: null });
      },
    };
    return builder;
  };

  return {
    from: (table: string) => makeBuilder(table),
    rpc: async (fn: string) => {
      if (fn === 'get_leagues_summary') {
        return {
          data: [{ league_code: 'E0', league_name: 'ENG-Premier League', matches: 2040 }],
          error: null,
        };
      }
      if (fn === 'get_teams_directory') {
        return { data: [{ team: 'Arsenal', league_code: 'E0' }], error: null };
      }
      if (fn === 'get_markets_summary') {
        return {
          data: [{ group_key: 'E0', group_label: 'ENG-Premier League', matches: 380, btts_pct: 54.2 }],
          error: null,
        };
      }
      return { data: [], error: null };
    },
  };
}

describe('NestJS + Supabase HTTP Endpoints & Weekly Scheduler', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const mockClient = createMockSupabaseClient();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SupabaseService)
      .useValue({
        isConfigured: () => true,
        getClient: () => mockClient,
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns DB counts and active weekly cron schedule', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.counts.leagues).toBe(10);
    expect(res.body.counts.matches).toBe(17692);
    expect(res.body.weekly_schedule.scheduler_running).toBe(true);
    expect(res.body.weekly_schedule.next_run_utc).toBeTruthy();
  });

  it('GET /leagues, /teams, /markets/summary work via Supabase RPC', async () => {
    const leagues = await request(app.getHttpServer()).get('/leagues').expect(200);
    expect(leagues.body.leagues[0].league_code).toBe('E0');

    const teams = await request(app.getHttpServer()).get('/teams?league=E0&q=ars').expect(200);
    expect(teams.body.teams[0].team).toBe('Arsenal');

    const summary = await request(app.getHttpServer())
      .get('/markets/summary?group_by=league')
      .expect(200);
    expect(summary.body.rows[0].group_key).toBe('E0');
  });

  it('GET /matches, /matches/:id, /matches/:id/odds enforce filters & 400/404', async () => {
    const list = await request(app.getHttpServer())
      .get('/matches?league=E0&btts=true&min_corners=12&sort_by=total_corners')
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].match_id).toBe(101);

    await request(app.getHttpServer()).get('/matches?sort_by=invalid_col').expect(400);

    const detail = await request(app.getHttpServer()).get('/matches/101').expect(200);
    expect(detail.body.match.home_team).toBe('Arsenal');
    expect(detail.body.odds_count).toBe(1);

    const odds = await request(app.getHttpServer())
      .get('/matches/101/odds?market=1x2&timing=closing')
      .expect(200);
    expect(odds.body.count).toBe(1);

    await request(app.getHttpServer()).get('/matches/999999').expect(404);
  });

  it('GET /teams/:teamName/stats and /h2h compute betting profiles', async () => {
    const stats = await request(app.getHttpServer())
      .get('/teams/Arsenal/stats?venue=home')
      .expect(200);
    expect(stats.body.team).toBe('Arsenal');
    expect(stats.body.record.wins).toBe(1);
    expect(stats.body.props_averages.total_corners_avg).toBe(13);

    const h2h = await request(app.getHttpServer())
      .get('/h2h?team_a=Arsenal&team_b=Liverpool')
      .expect(200);
    expect(h2h.body.meetings).toBe(1);
    expect(h2h.body.summary.team_a_wins).toBe(1);
    expect(h2h.body.summary.btts_pct).toBe(100);
  });

  it('POST /jobs/sync validates league codes and GET /jobs/history returns schedule + runs', async () => {
    await request(app.getHttpServer())
      .post('/jobs/sync')
      .send({ leagues: ['BAD_CODE'] })
      .expect(400);

    const hist = await request(app.getHttpServer()).get('/jobs/history').expect(200);
    expect(hist.body.weekly_schedule.scheduler_running).toBe(true);
    expect(hist.body.runs).toHaveLength(1);
  });
});
