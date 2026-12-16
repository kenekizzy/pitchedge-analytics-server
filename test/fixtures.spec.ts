import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { resolveEspnTeamToDb } from '../src/fixtures/team-name.resolver';
import { SupabaseService } from '../src/supabase/supabase.service';

describe('ESPN -> Football-Data.co.uk Team Name Resolver', () => {
  it('resolves exact, aliased, accented, and fuzzy team names across leagues', () => {
    const epl = ['Arsenal', 'Liverpool', 'Man United', 'Man City', 'Wolves', "Nott'm Forest", 'Brighton'];
    expect(resolveEspnTeamToDb('Arsenal', epl)).toEqual({ dbName: 'Arsenal', matched: true });
    expect(resolveEspnTeamToDb('Manchester United', epl)).toEqual({
      dbName: 'Man United',
      matched: true,
    });
    expect(resolveEspnTeamToDb('Wolverhampton Wanderers', epl)).toEqual({
      dbName: 'Wolves',
      matched: true,
    });
    expect(resolveEspnTeamToDb('Nottingham Forest', epl)).toEqual({
      dbName: "Nott'm Forest",
      matched: true,
    });
    expect(resolveEspnTeamToDb('Brighton & Hove Albion', epl)).toEqual({
      dbName: 'Brighton',
      matched: true,
    });

    const laLiga = ['Real Madrid', 'Barcelona', 'Ath Madrid', 'Ath Bilbao', 'Betis', 'Alaves'];
    expect(resolveEspnTeamToDb('Atlético Madrid', laLiga)).toEqual({
      dbName: 'Ath Madrid',
      matched: true,
    });
    expect(resolveEspnTeamToDb('Athletic Club', laLiga)).toEqual({
      dbName: 'Ath Bilbao',
      matched: true,
    });
    expect(resolveEspnTeamToDb('Deportivo Alavés', laLiga)).toEqual({
      dbName: 'Alaves',
      matched: true,
    });

    const ligue1 = ['Paris SG', 'Marseille', 'Lyon', 'St Etienne'];
    expect(resolveEspnTeamToDb('Paris Saint-Germain', ligue1)).toEqual({
      dbName: 'Paris SG',
      matched: true,
    });
    expect(resolveEspnTeamToDb('AS Saint-Étienne', ligue1)).toEqual({
      dbName: 'St Etienne',
      matched: true,
    });

    const subLeagues = ['QPR', 'Sheffield Weds', 'Peterboro', 'Schalke 04', 'Sp Gijon'];
    expect(resolveEspnTeamToDb('Queens Park Rangers', subLeagues)).toEqual({
      dbName: 'QPR',
      matched: true,
    });
    expect(resolveEspnTeamToDb('Sheffield Wednesday', subLeagues)).toEqual({
      dbName: 'Sheffield Weds',
      matched: true,
    });
    expect(resolveEspnTeamToDb('Peterborough United', subLeagues)).toEqual({
      dbName: 'Peterboro',
      matched: true,
    });
    expect(resolveEspnTeamToDb('FC Schalke 04', subLeagues)).toEqual({
      dbName: 'Schalke 04',
      matched: true,
    });
    expect(resolveEspnTeamToDb('Sporting Gijón', subLeagues)).toEqual({
      dbName: 'Sp Gijon',
      matched: true,
    });

    const unmatched = resolveEspnTeamToDb('Completely Unknown FC', epl);
    expect(unmatched).toEqual({ dbName: 'Completely Unknown FC', matched: false });
  });
});

describe('GET /fixtures/upcoming HTTP E2E', () => {
  let app: INestApplication;
  const originalFetch = global.fetch;

  beforeAll(async () => {
    process.env.DISABLE_SCHEDULER = 'true';
    const mockSupabase = {
      rpc: async (fn: string) => {
        if (fn === 'get_teams_directory') {
          return {
            data: [
              { team: 'Man United', league_code: 'E0' },
              { team: 'Wolves', league_code: 'E0' },
              { team: 'Arsenal', league_code: 'E0' },
              { team: 'QPR', league_code: 'E1' },
              { team: 'Leeds', league_code: 'E1' },
              { team: 'Ath Madrid', league_code: 'SP1' },
              { team: 'Real Madrid', league_code: 'SP1' },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SupabaseService)
      .useValue({
        isConfigured: () => true,
        getClient: () => mockSupabase,
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  afterAll(async () => {
    await app.close();
  });

  it('fetches scheduled ESPN fixtures via calendar + single-date queries, skips finished matches, resolves DB names, and caches', async () => {
    const fetchMock = jest.fn().mockImplementation(async (url: string) => {
      // Never sends a YYYYMMDD-YYYYMMDD range to ESPN
      expect(url).not.toMatch(/dates=\d{8}-\d{8}/);

      if (!url.includes('dates=')) {
        return {
          ok: true,
          headers: new Headers({ date: 'Wed, 09 Dec 2026 09:00:00 GMT' }),
          json: async () => ({
            leagues: [
              {
                calendar: ['2026-12-12T08:00Z', '2026-12-28T08:00Z'],
              },
            ],
            events: [
              {
                id: 'evt-finished',
                date: '2026-12-08T20:00Z',
                competitions: [
                  {
                    date: '2026-12-08T20:00Z',
                    status: { type: { state: 'post', shortDetail: 'FT' } },
                    competitors: [],
                  },
                ],
              },
            ],
          }),
        };
      }

      return {
        ok: true,
        headers: new Headers({ date: 'Wed, 09 Dec 2026 09:00:00 GMT' }),
        json: async () => ({
          events: [
            {
              id: 'evt-1',
              date: '2026-12-12T15:00Z',
              competitions: [
                {
                  date: '2026-12-12T15:00Z',
                  venue: { fullName: 'Old Trafford' },
                  status: { type: { state: 'pre', shortDetail: 'Sat 3:00 PM' } },
                  competitors: [
                    {
                      homeAway: 'home',
                      team: {
                        displayName: 'Manchester United',
                        shortDisplayName: 'Man Utd',
                        logo: 'https://a.espncdn.com/man-utd.png',
                      },
                    },
                    {
                      homeAway: 'away',
                      team: {
                        displayName: 'Wolverhampton Wanderers',
                        shortDisplayName: 'Wolves',
                        logo: 'https://a.espncdn.com/wolves.png',
                      },
                    },
                  ],
                },
              ],
            },
          ],
        }),
      };
    });
    global.fetch = fetchMock as any;

    const first = await request(app.getHttpServer())
      .get('/fixtures/upcoming?league=E0&days=10')
      .expect(200);

    expect(first.body.cached).toBe(false);
    expect(first.body.count).toBe(1);
    expect(first.body.fixtures[0].home_team.display_name).toBe('Manchester United');
    expect(first.body.fixtures[0].home_team.db_name).toBe('Man United');
    expect(first.body.fixtures[0].home_team.db_matched).toBe(true);
    expect(first.body.fixtures[0].away_team.db_name).toBe('Wolves');
    expect(first.body.fixtures[0].venue).toBe('Old Trafford');

    // Second call uses 10-minute RAM cache
    const second = await request(app.getHttpServer())
      .get('/fixtures/upcoming?league=E0&days=10')
      .expect(200);
    expect(second.body.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2); // 1 base scoreboard + 1 calendar day

    // Invalid league & days validation
    await request(app.getHttpServer()).get('/fixtures/upcoming?league=BAD').expect(400);
    await request(app.getHttpServer()).get('/fixtures/upcoming?days=99').expect(400);
  });

  it('fetches UCL, UEL, and UECL fixtures and resolves teams across all Top 10 leagues', async () => {
    const requestedUrls: string[] = [];
    global.fetch = jest.fn().mockImplementation(async (url: string) => {
      requestedUrls.push(url);
      if (url.includes('uefa.champions')) {
        return {
          ok: true,
          headers: new Headers({ date: 'Wed, 09 Dec 2026 09:00:00 GMT' }),
          json: async () => ({
            leagues: [{ calendar: [] }],
            events: [
              {
                id: 'ucl-1',
                date: '2026-12-10T20:00Z',
                competitions: [
                  {
                    date: '2026-12-10T20:00Z',
                    venue: { fullName: 'Emirates Stadium' },
                    status: { type: { state: 'pre', shortDetail: 'Thu 8:00 PM' } },
                    competitors: [
                      {
                        homeAway: 'home',
                        team: { displayName: 'Arsenal', shortDisplayName: 'Arsenal' },
                      },
                      {
                        homeAway: 'away',
                        team: { displayName: 'Atlético Madrid', shortDisplayName: 'Atleti' },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        headers: new Headers({ date: 'Wed, 09 Dec 2026 09:00:00 GMT' }),
        json: async () => ({ leagues: [{ calendar: [] }], events: [] }),
      };
    }) as any;

    const res = await request(app.getHttpServer())
      .get('/fixtures/upcoming?league=UCL,UEL,UECL&days=10')
      .expect(200);

    expect(requestedUrls.some((u) => u.includes('uefa.champions'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('uefa.europa/scoreboard'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('uefa.europa.conf'))).toBe(true);

    expect(res.body.count).toBe(1);
    expect(res.body.fixtures[0].league_code).toBe('UCL');
    expect(res.body.fixtures[0].is_european).toBe(true);
    expect(res.body.fixtures[0].home_team.db_name).toBe('Arsenal');
    expect(res.body.fixtures[0].away_team.db_name).toBe('Ath Madrid');
    expect(res.body.fixtures[0].away_team.db_matched).toBe(true);
  });

  it('fetches domestic cup & sub-league fixtures, supports category filtering, and resolves cross-tier teams', async () => {
    const requestedUrls: string[] = [];
    global.fetch = jest.fn().mockImplementation(async (url: string) => {
      requestedUrls.push(url);
      if (url.includes('eng.fa')) {
        return {
          ok: true,
          headers: new Headers({ date: 'Wed, 09 Dec 2026 09:00:00 GMT' }),
          json: async () => ({
            leagues: [{ calendar: [] }],
            events: [
              {
                id: 'fa-1',
                date: '2026-12-12T15:00Z',
                competitions: [
                  {
                    date: '2026-12-12T15:00Z',
                    venue: { fullName: 'Emirates Stadium' },
                    status: { type: { state: 'pre', shortDetail: 'Sat 3:00 PM' } },
                    competitors: [
                      {
                        homeAway: 'home',
                        team: { displayName: 'Arsenal', shortDisplayName: 'Arsenal' },
                      },
                      {
                        homeAway: 'away',
                        team: { displayName: 'Queens Park Rangers', shortDisplayName: 'QPR' },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        headers: new Headers({ date: 'Wed, 09 Dec 2026 09:00:00 GMT' }),
        json: async () => ({ leagues: [{ calendar: [] }], events: [] }),
      };
    }) as any;

    const cupRes = await request(app.getHttpServer())
      .get('/fixtures/upcoming?league=ENG_FA,ENG_EFL&days=10')
      .expect(200);

    expect(requestedUrls.some((u) => u.includes('eng.fa/scoreboard'))).toBe(true);
    expect(requestedUrls.some((u) => u.includes('eng.league_cup/scoreboard'))).toBe(true);
    expect(cupRes.body.count).toBe(1);
    expect(cupRes.body.fixtures[0].league_code).toBe('ENG_FA');
    expect(cupRes.body.fixtures[0].category).toBe('domestic_cup');
    expect(cupRes.body.fixtures[0].is_cup).toBe(true);
    expect(cupRes.body.fixtures[0].is_european).toBe(false);
    expect(cupRes.body.fixtures[0].home_team.db_name).toBe('Arsenal');
    expect(cupRes.body.fixtures[0].away_team.db_name).toBe('QPR');
    expect(cupRes.body.fixtures[0].away_team.db_matched).toBe(true);

    // Sub-league category filter
    const subRes = await request(app.getHttpServer())
      .get('/fixtures/upcoming?category=sub_league&league=E1&days=10')
      .expect(200);
    expect(subRes.body.count).toBe(0);
    expect(requestedUrls.some((u) => u.includes('eng.2/scoreboard'))).toBe(true);

    // Invalid category returns 400
    await request(app.getHttpServer())
      .get('/fixtures/upcoming?category=invalid_cat')
      .expect(400);
  });
});
