import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { resolveEspnTeamToDb } from './team-name.resolver';

export type CompetitionCategory = 'uefa' | 'top_league' | 'sub_league' | 'domestic_cup';

export interface LeagueCatalogEntry {
  league_code: string;
  league_name: string;
  country: string;
  espn_code: string;
  category: CompetitionCategory;
  tier?: number;
  is_european?: boolean;
  is_cup?: boolean;
}

export const UEFA_COMPETITIONS: LeagueCatalogEntry[] = [
  {
    league_code: 'UCL',
    league_name: 'UEFA Champions League',
    country: 'Europe',
    espn_code: 'uefa.champions',
    category: 'uefa',
    is_european: true,
    is_cup: true,
  },
  {
    league_code: 'UEL',
    league_name: 'UEFA Europa League',
    country: 'Europe',
    espn_code: 'uefa.europa',
    category: 'uefa',
    is_european: true,
    is_cup: true,
  },
  {
    league_code: 'UECL',
    league_name: 'UEFA Conference League',
    country: 'Europe',
    espn_code: 'uefa.europa.conf',
    category: 'uefa',
    is_european: true,
    is_cup: true,
  },
];

export const TOP_10_LEAGUES: LeagueCatalogEntry[] = [
  { league_code: 'E0', league_name: 'ENG-Premier League', country: 'England', espn_code: 'eng.1', category: 'top_league', tier: 1 },
  { league_code: 'I1', league_name: 'ITA-Serie A', country: 'Italy', espn_code: 'ita.1', category: 'top_league', tier: 1 },
  { league_code: 'SP1', league_name: 'ESP-La Liga', country: 'Spain', espn_code: 'esp.1', category: 'top_league', tier: 1 },
  { league_code: 'D1', league_name: 'GER-Bundesliga', country: 'Germany', espn_code: 'ger.1', category: 'top_league', tier: 1 },
  { league_code: 'F1', league_name: 'FRA-Ligue 1', country: 'France', espn_code: 'fra.1', category: 'top_league', tier: 1 },
  { league_code: 'P1', league_name: 'POR-Primeira Liga', country: 'Portugal', espn_code: 'por.1', category: 'top_league', tier: 1 },
  { league_code: 'B1', league_name: 'BEL-First Division A', country: 'Belgium', espn_code: 'bel.1', category: 'top_league', tier: 1 },
  { league_code: 'N1', league_name: 'NED-Eredivisie', country: 'Netherlands', espn_code: 'ned.1', category: 'top_league', tier: 1 },
  { league_code: 'T1', league_name: 'TUR-Super Lig', country: 'Turkey', espn_code: 'tur.1', category: 'top_league', tier: 1 },
  { league_code: 'G1', league_name: 'GRE-Super League', country: 'Greece', espn_code: 'gre.1', category: 'top_league', tier: 1 },
];

export const SUB_LEAGUES: LeagueCatalogEntry[] = [
  { league_code: 'E1', league_name: 'ENG-EFL Championship', country: 'England', espn_code: 'eng.2', category: 'sub_league', tier: 2 },
  { league_code: 'E2', league_name: 'ENG-League One', country: 'England', espn_code: 'eng.3', category: 'sub_league', tier: 3 },
  { league_code: 'E3', league_name: 'ENG-League Two', country: 'England', espn_code: 'eng.4', category: 'sub_league', tier: 4 },
  { league_code: 'I2', league_name: 'ITA-Serie B', country: 'Italy', espn_code: 'ita.2', category: 'sub_league', tier: 2 },
  { league_code: 'SP2', league_name: 'ESP-La Liga 2', country: 'Spain', espn_code: 'esp.2', category: 'sub_league', tier: 2 },
  { league_code: 'D2', league_name: 'GER-2. Bundesliga', country: 'Germany', espn_code: 'ger.2', category: 'sub_league', tier: 2 },
  { league_code: 'F2', league_name: 'FRA-Ligue 2', country: 'France', espn_code: 'fra.2', category: 'sub_league', tier: 2 },
];

export const DOMESTIC_LEAGUES: LeagueCatalogEntry[] = [...TOP_10_LEAGUES, ...SUB_LEAGUES];

export const DOMESTIC_CUPS: LeagueCatalogEntry[] = [
  { league_code: 'ENG_FA', league_name: 'ENG-FA Cup', country: 'England', espn_code: 'eng.fa', category: 'domestic_cup', is_cup: true },
  { league_code: 'ENG_EFL', league_name: 'ENG-EFL Cup', country: 'England', espn_code: 'eng.league_cup', category: 'domestic_cup', is_cup: true },
  { league_code: 'ESP_CDR', league_name: 'ESP-Copa del Rey', country: 'Spain', espn_code: 'esp.copa_del_rey', category: 'domestic_cup', is_cup: true },
  { league_code: 'ITA_CI', league_name: 'ITA-Coppa Italia', country: 'Italy', espn_code: 'ita.coppa_italia', category: 'domestic_cup', is_cup: true },
  { league_code: 'GER_DFB', league_name: 'GER-DFB-Pokal', country: 'Germany', espn_code: 'ger.dfb_pokal', category: 'domestic_cup', is_cup: true },
  { league_code: 'FRA_CDF', league_name: 'FRA-Coupe de France', country: 'France', espn_code: 'fra.coupe_de_france', category: 'domestic_cup', is_cup: true },
  { league_code: 'NED_KNVB', league_name: 'NED-KNVB Cup', country: 'Netherlands', espn_code: 'ned.cup', category: 'domestic_cup', is_cup: true },
  { league_code: 'POR_TACA', league_name: 'POR-Taça de Portugal', country: 'Portugal', espn_code: 'por.taca', category: 'domestic_cup', is_cup: true },
  { league_code: 'BEL_CUP', league_name: 'BEL-Croky Cup', country: 'Belgium', espn_code: 'bel.cup', category: 'domestic_cup', is_cup: true },
  { league_code: 'TUR_CUP', league_name: 'TUR-Turkish Cup', country: 'Turkey', espn_code: 'tur.cup', category: 'domestic_cup', is_cup: true },
  { league_code: 'GRE_CUP', league_name: 'GRE-Greek Football Cup', country: 'Greece', espn_code: 'gre.cup', category: 'domestic_cup', is_cup: true },
];

export const ALL_COMPETITIONS: LeagueCatalogEntry[] = [
  ...UEFA_COMPETITIONS,
  ...TOP_10_LEAGUES,
  ...SUB_LEAGUES,
  ...DOMESTIC_CUPS,
];

export const EUROPEAN_COMPETITION_CODES = new Set(UEFA_COMPETITIONS.map((c) => c.league_code));
export const DOMESTIC_CUP_CODES = new Set(DOMESTIC_CUPS.map((c) => c.league_code));
export const CUP_COMPETITION_CODES = new Set([
  ...EUROPEAN_COMPETITION_CODES,
  ...DOMESTIC_CUP_CODES,
]);
export const DOMESTIC_LEAGUE_COUNTRY = new Map(
  DOMESTIC_LEAGUES.map((l) => [l.league_code, l.country]),
);
const VALID_CATEGORIES = new Set<CompetitionCategory>([
  'uefa',
  'top_league',
  'sub_league',
  'domestic_cup',
]);

export interface UpcomingFixtureTeam {
  display_name: string;
  short_name: string;
  db_name: string;
  logo_url: string | null;
  db_matched: boolean;
}

export interface UpcomingFixtureItem {
  espn_event_id: string;
  league_code: string;
  league_name: string;
  country: string;
  category: CompetitionCategory;
  is_european: boolean;
  is_cup: boolean;
  kickoff_utc: string;
  status: 'scheduled' | 'live' | 'completed';
  status_detail: string;
  venue: string | null;
  home_team: UpcomingFixtureTeam;
  away_team: UpcomingFixtureTeam;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

interface EspnScoreboardPayload {
  events?: Array<Record<string, any>>;
  leagues?: Array<{
    calendar?: Array<string | { startDate?: string; value?: string }>;
  }>;
}

const FIXTURES_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const TEAMS_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_CALENDAR_DAYS_PER_LEAGUE = 6;
const ESPN_FETCH_CONCURRENCY = 6;
const ESPN_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; NestFootballFixtures/1.0)',
  Accept: 'application/json',
};

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runner = async () => {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i]);
    }
  };

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

function formatEspnDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function extractCalendarDates(payload: EspnScoreboardPayload): Date[] {
  const rawCalendar = payload.leagues?.[0]?.calendar ?? [];
  const dates: Date[] = [];

  for (const entry of rawCalendar) {
    const str =
      typeof entry === 'string' ? entry : entry?.startDate || entry?.value || '';
    if (!str) continue;
    const ms = Date.parse(str);
    if (Number.isFinite(ms)) {
      dates.push(new Date(ms));
    }
  }

  return dates.sort((a, b) => a.getTime() - b.getTime());
}

@Injectable()
export class FixturesService {
  private readonly logger = new Logger(FixturesService.name);
  private readonly fixturesCache = new Map<
    string,
    CacheEntry<{ fixtures: UpcomingFixtureItem[]; dateRange: { from: string; to: string } }>
  >();
  private teamsCache: CacheEntry<Map<string, string[]>> | null = null;

  constructor(private readonly supabase: SupabaseService) {}

  private async getTeamsByLeague(): Promise<Map<string, string[]>> {
    const now = Date.now();
    if (this.teamsCache && this.teamsCache.expiresAt > now) {
      return this.teamsCache.value;
    }

    const map = new Map<string, string[]>();
    if (!this.supabase.isConfigured()) {
      return map;
    }

    const client = this.supabase.getClient();
    const { data, error } = await client.rpc('get_teams_directory', {
      p_leagues: null,
      p_seasons: null,
      p_search: null,
    });

    if (error) {
      this.logger.warn(`Failed loading teams directory for resolver: ${error.message}`);
      return map;
    }

    const rows = (data ?? []) as Array<{ team: string; league_code: string }>;
    for (const row of rows) {
      const list = map.get(row.league_code) ?? [];
      list.push(row.team);
      map.set(row.league_code, list);
    }

    this.teamsCache = { expiresAt: now + TEAMS_CACHE_TTL_MS, value: map };
    return map;
  }

  private parseEvents(
    events: Array<Record<string, any>>,
    league: LeagueCatalogEntry,
    dbTeams: string[],
    includeLive: boolean,
  ): UpcomingFixtureItem[] {
    const items: UpcomingFixtureItem[] = [];

    for (const ev of events) {
      const comp = ev.competitions?.[0];
      if (!comp) continue;

      const state = String(comp.status?.type?.state || ev.status?.type?.state || '').toLowerCase();
      if (state === 'post') continue; // skip finished matches
      if (state === 'in' && !includeLive) continue;

      const competitors = (comp.competitors ?? []) as Array<Record<string, any>>;
      const homeComp = competitors.find((c) => c.homeAway === 'home');
      const awayComp = competitors.find((c) => c.homeAway === 'away');
      if (!homeComp?.team || !awayComp?.team) continue;

      const homeDisplay = String(
        homeComp.team.displayName || homeComp.team.name || homeComp.team.shortDisplayName || '',
      ).trim();
      const awayDisplay = String(
        awayComp.team.displayName || awayComp.team.name || awayComp.team.shortDisplayName || '',
      ).trim();
      if (!homeDisplay || !awayDisplay) continue;

      const homeResolved = resolveEspnTeamToDb(homeDisplay, dbTeams);
      const awayResolved = resolveEspnTeamToDb(awayDisplay, dbTeams);

      items.push({
        espn_event_id: String(ev.id),
        league_code: league.league_code,
        league_name: league.league_name,
        country: league.country,
        category: league.category,
        is_european: Boolean(league.is_european),
        is_cup: Boolean(league.is_cup),
        kickoff_utc: String(comp.date || ev.date),
        status: state === 'in' ? 'live' : 'scheduled',
        status_detail: String(
          comp.status?.type?.shortDetail || comp.status?.type?.description || 'Scheduled',
        ),
        venue: comp.venue?.fullName ? String(comp.venue.fullName) : null,
        home_team: {
          display_name: homeDisplay,
          short_name: String(homeComp.team.shortDisplayName || homeDisplay),
          db_name: homeResolved.dbName,
          logo_url: homeComp.team.logo ? String(homeComp.team.logo) : null,
          db_matched: homeResolved.matched,
        },
        away_team: {
          display_name: awayDisplay,
          short_name: String(awayComp.team.shortDisplayName || awayDisplay),
          db_name: awayResolved.dbName,
          logo_url: awayComp.team.logo ? String(awayComp.team.logo) : null,
          db_matched: awayResolved.matched,
        },
      });
    }

    return items;
  }

  private async fetchEspnJson(url: string, label: string): Promise<{
    payload: EspnScoreboardPayload;
    serverDateMs: number | null;
  }> {
    const resp = await fetch(url, { headers: ESPN_HEADERS });
    if (!resp.ok) {
      throw new Error(`ESPN HTTP ${resp.status} for ${label}`);
    }
    const dateHeader = resp.headers?.get?.('date');
    const parsedHeaderMs = dateHeader ? Date.parse(dateHeader) : Number.NaN;
    const serverDateMs = Number.isFinite(parsedHeaderMs) ? parsedHeaderMs : null;
    const payload = (await resp.json()) as EspnScoreboardPayload;
    return { payload, serverDateMs };
  }

  private async fetchEspnLeagueFixtures(
    league: LeagueCatalogEntry,
    windowDays: number,
    dbTeams: string[],
    includeLive: boolean,
  ): Promise<{ items: UpcomingFixtureItem[]; referenceNowMs: number }> {
    const baseUrl = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league.espn_code}/scoreboard`;

    // 1. Fetch default scoreboard (never uses date ranges; includes current round + season calendar)
    const { payload: basePayload, serverDateMs } = await this.fetchEspnJson(
      baseUrl,
      `${league.league_code} (${league.espn_code})`,
    );

    const referenceNowMs = serverDateMs ?? Date.now();
    const startMs = referenceNowMs - 12 * 3_600_000; // include matches starting today in any timezone
    const endMs = referenceNowMs + windowDays * 86_400_000;

    const dedup = new Map<string, UpcomingFixtureItem>();
    for (const item of this.parseEvents(basePayload.events ?? [], league, dbTeams, includeLive)) {
      dedup.set(item.espn_event_id, item);
    }

    // 2. Discover upcoming matchdays in [now, now + windowDays] from ESPN's calendar
    //    and fetch each matchday with single-date ?dates=YYYYMMDD (avoids ESPN HTTP 400 on ranges)
    const calendarDates = extractCalendarDates(basePayload);
    const matchingDayStrings: string[] = [];
    const seenDayStr = new Set<string>();

    for (const d of calendarDates) {
      const ms = d.getTime();
      if (ms >= startMs && ms <= endMs) {
        const ymd = formatEspnDate(d);
        if (!seenDayStr.has(ymd)) {
          seenDayStr.add(ymd);
          matchingDayStrings.push(ymd);
        }
      }
    }

    // If league is in a short break and no matchdays fall in windowDays, grab the next 2 scheduled matchdays
    if (matchingDayStrings.length === 0 && dedup.size === 0 && calendarDates.length > 0) {
      for (const d of calendarDates) {
        if (d.getTime() >= startMs) {
          const ymd = formatEspnDate(d);
          if (!seenDayStr.has(ymd)) {
            seenDayStr.add(ymd);
            matchingDayStrings.push(ymd);
          }
          if (matchingDayStrings.length >= 2) break;
        }
      }
    }

    const daysToFetch = matchingDayStrings.slice(0, MAX_CALENDAR_DAYS_PER_LEAGUE);
    if (daysToFetch.length > 0) {
      const dayPayloads = await Promise.all(
        daysToFetch.map(async (ymd) => {
          try {
            const res = await this.fetchEspnJson(
              `${baseUrl}?dates=${ymd}`,
              `${league.league_code} (${ymd})`,
            );
            return res.payload.events ?? [];
          } catch (err) {
            this.logger.warn(
              `Skipping ESPN day ${ymd} for ${league.league_code}: ${err instanceof Error ? err.message : String(err)}`,
            );
            return [] as Array<Record<string, any>>;
          }
        }),
      );

      for (const events of dayPayloads) {
        for (const item of this.parseEvents(events, league, dbTeams, includeLive)) {
          dedup.set(item.espn_event_id, item);
        }
      }
    }

    return { items: [...dedup.values()], referenceNowMs };
  }

  async getUpcomingFixtures(params: {
    league?: string;
    category?: string;
    days?: string;
    include_live?: string;
    fresh?: string;
  }) {
    const daysRaw = params.days ? Number(params.days) : 10;
    if (!Number.isInteger(daysRaw) || daysRaw < 1 || daysRaw > 21) {
      throw new BadRequestException("Invalid 'days' parameter. Must be an integer between 1 and 21.");
    }

    const includeLive = params.include_live?.toLowerCase() !== 'false';
    const fresh = params.fresh?.toLowerCase() === 'true' || params.fresh === '1';

    let targetLeagues = ALL_COMPETITIONS;
    if (params.category && params.category.trim() !== '') {
      const requestedCats = params.category
        .split(',')
        .map((s) => s.trim().toLowerCase() as CompetitionCategory)
        .filter(Boolean);
      const invalidCats = requestedCats.filter((c) => !VALID_CATEGORIES.has(c));
      if (invalidCats.length > 0) {
        throw new BadRequestException(
          `Unknown category value(s): ${invalidCats.join(', ')}. Valid: ${[...VALID_CATEGORIES].join(', ')}`,
        );
      }
      const catSet = new Set(requestedCats);
      targetLeagues = targetLeagues.filter((l) => catSet.has(l.category));
    }

    if (params.league && params.league.trim() !== '') {
      const requested = params.league
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const byCode = new Map(ALL_COMPETITIONS.map((l) => [l.league_code, l]));
      const invalid = requested.filter((c) => !byCode.has(c));
      if (invalid.length > 0) {
        throw new BadRequestException(
          `Unknown league code(s): ${invalid.join(', ')}. Valid: ${ALL_COMPETITIONS.map((l) => l.league_code).join(', ')}`,
        );
      }
      const reqSet = new Set(requested);
      targetLeagues = params.category?.trim()
        ? targetLeagues.filter((l) => reqSet.has(l.league_code))
        : requested.map((c) => byCode.get(c)!);
    }

    const cacheKey = `${targetLeagues.map((l) => l.league_code).join(',')}|${daysRaw}|${includeLive}`;
    const cached = !fresh ? this.fixturesCache.get(cacheKey) : undefined;
    if (cached && cached.expiresAt > Date.now()) {
      return {
        window_days: daysRaw,
        date_range: cached.value.dateRange,
        cached: true,
        count: cached.value.fixtures.length,
        warnings: [],
        fixtures: cached.value.fixtures,
      };
    }

    const teamsByLeague = await this.getTeamsByLeague();
    const allDbTeams = [...new Set([...teamsByLeague.values()].flat())];
    const teamsByCountry = new Map<string, string[]>();
    for (const [leagueCode, teams] of teamsByLeague.entries()) {
      const country = DOMESTIC_LEAGUE_COUNTRY.get(leagueCode);
      if (!country) continue;
      const existing = teamsByCountry.get(country) ?? [];
      existing.push(...teams);
      teamsByCountry.set(country, existing);
    }
    for (const [country, teams] of teamsByCountry.entries()) {
      teamsByCountry.set(country, [...new Set(teams)]);
    }

    const warnings: string[] = [];
    let referenceNowMs = Date.now();

    const results = await runWithConcurrency(
      targetLeagues,
      ESPN_FETCH_CONCURRENCY,
      async (lg) => {
        try {
          let candidateTeams: string[];
          if (lg.is_european) {
            candidateTeams = allDbTeams;
          } else if (lg.category === 'domestic_cup') {
            candidateTeams = teamsByCountry.get(lg.country) ?? allDbTeams;
          } else {
            const exactLeagueTeams = teamsByLeague.get(lg.league_code) ?? [];
            const countryTeams = teamsByCountry.get(lg.country) ?? [];
            candidateTeams =
              countryTeams.length > exactLeagueTeams.length
                ? [...new Set([...exactLeagueTeams, ...countryTeams])]
                : exactLeagueTeams;
          }

          const res = await this.fetchEspnLeagueFixtures(
            lg,
            daysRaw,
            candidateTeams,
            includeLive,
          );
          referenceNowMs = res.referenceNowMs;
          return res.items;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.warn(msg);
          warnings.push(msg);
          return [] as UpcomingFixtureItem[];
        }
      },
    );

    const fixtures = results
      .flat()
      .sort(
        (a, b) =>
          a.kickoff_utc.localeCompare(b.kickoff_utc) ||
          a.league_code.localeCompare(b.league_code),
      );

    const dateRange = {
      from: formatEspnDate(new Date(referenceNowMs)),
      to: formatEspnDate(new Date(referenceNowMs + daysRaw * 86_400_000)),
    };

    if (fixtures.length > 0 || warnings.length === 0) {
      this.fixturesCache.set(cacheKey, {
        expiresAt: Date.now() + FIXTURES_CACHE_TTL_MS,
        value: { fixtures, dateRange },
      });
    }

    return {
      window_days: daysRaw,
      date_range: dateRange,
      cached: false,
      count: fixtures.length,
      warnings,
      fixtures,
    };
  }
}
