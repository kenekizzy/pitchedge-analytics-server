import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CoachesService } from '../fixtures/coaches.service';
import {
  CompetitionCategory,
  CUP_COMPETITION_CODES,
  DOMESTIC_CUP_CODES,
  DOMESTIC_LEAGUES,
  FixturesService,
  UpcomingFixtureItem,
} from '../fixtures/fixtures.service';
import {
  buildTeamInjuryReport,
  InjuriesService,
  MatchEnrichmentResult,
  TeamInjuryReport,
} from '../fixtures/injuries.service';
import { SupabaseService } from '../supabase/supabase.service';
import { TwoSidedCountMatchInput, TwoSidedCountModel } from './models/count-prop.model';
import {
  buildDixonColesMatrix,
  computeBlendedGoalTarget,
  DixonColesMatchInput,
  DixonColesModel,
} from './models/dixon-coles';
import {
  calculateMarkets,
  MarketGroupKey,
  MarketGroupPrediction,
} from './models/market-calculator';
import { clamp, roundTo } from './models/math-utils';
import { evaluateRivalry } from './models/rivalry';

export interface PredictionQueryParams {
  home_team?: string;
  away_team?: string;
  league?: string;
  competition?: string;
  last_n?: string;
  as_of?: string;
  kickoff_utc?: string;
  espn_event_id?: string;
  referee?: string;
  home_coach?: string;
  away_coach?: string;
  coach_h2h_home_wins?: string;
  coach_h2h_draws?: string;
  coach_h2h_away_wins?: string;
  include_injuries?: string;
  include_score_matrix?: string;
}

export interface RawMatchRow {
  match_id: number;
  league_code: string;
  season: string;
  match_date: string;
  home_team: string;
  away_team: string;
  referee: string | null;
  fthg: number | null;
  ftag: number | null;
  ftr: string | null;
  hthg: number | null;
  htag: number | null;
  hxg: number | null;
  axg: number | null;
  home_shots: number | null;
  away_shots: number | null;
  home_sot: number | null;
  away_sot: number | null;
  home_fouls: number | null;
  away_fouls: number | null;
  home_corners: number | null;
  away_corners: number | null;
  home_yellows: number | null;
  away_yellows: number | null;
  home_reds: number | null;
  away_reds: number | null;
}

export const MATCH_SELECT_COLUMNS = [
  'match_id',
  'league_code',
  'season',
  'match_date',
  'home_team',
  'away_team',
  'referee',
  'fthg',
  'ftag',
  'ftr',
  'hthg',
  'htag',
  'hxg',
  'axg',
  'home_shots',
  'away_shots',
  'home_sot',
  'away_sot',
  'home_fouls',
  'away_fouls',
  'home_corners',
  'away_corners',
  'home_yellows',
  'away_yellows',
  'home_reds',
  'away_reds',
].join(',');

const DEFAULT_LAST_N = 40;
const MAX_LAST_N = 100;
const MIN_LAST_N = 10;
const MAX_H2H_MATCHES = 50;
const LEAGUE_CONTEXT_LIMIT = 800; // ~2+ full seasons for true opponent-strength graph
const LEAGUE_CACHE_TTL_MS = 10 * 60 * 1000;
const DECAY_XI_GOALS = 0.004; // ~173-day half-life for goals
const DECAY_XI_PROPS = 0.003; // ~231-day half-life for corners & cards
const H2H_DECAY_XI = 0.0018;
const MAX_H2H_BLEND = 0.12; // conservative cap to avoid overfitting small H2H samples

/**
 * League-strength prior (log-goal scale) applied ONLY on cross-league matchups
 * (UEFA European ties and domestic cup ties across tiers, e.g. EPL vs Championship/League One).
 */
const LEAGUE_STRENGTH_PRIOR: Record<string, number> = {
  // Top 10 UEFA Tier 1 leagues
  E0: 0.16,
  SP1: 0.13,
  I1: 0.11,
  D1: 0.1,
  F1: 0.06,
  P1: -0.04,
  N1: -0.05,
  B1: -0.08,
  T1: -0.1,
  G1: -0.14,
  // Sub-leagues (Big 5 Tier 2 + England Tiers 3-4)
  E1: -0.18,
  D2: -0.22,
  SP2: -0.22,
  I2: -0.24,
  F2: -0.26,
  E2: -0.44,
  E3: -0.66,
};

const DOMESTIC_CUP_PARITY_COMPRESSION = 0.06; // Mild squad-rotation dampening in domestic cups

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

interface LeagueFittedBundle {
  leagueCode: string;
  matches: RawMatchRow[];
  knownTeams: string[];
  teamMatchCounts: Map<string, number>;
  teamLatestDate: Map<string, string>;
  teamRecentFouls: Map<string, number>;
  ftModel: DixonColesModel;
  h1Model: DixonColesModel | null;
  cornerModel: TwoSidedCountModel;
  cardModel: TwoSidedCountModel;
  leagueH1Share: number;
  leagueAvgFouls: number;
  leagueAvgCards: number;
}

export interface DailyTopQueryParams {
  days?: string;
  limit?: string;
  mode?: string;
  market?: string;
  league?: string;
  category?: string;
  fresh?: string;
}

export interface DailyTopPickItem {
  rank: number;
  espn_event_id: string;
  league_code: string;
  league_name: string;
  country: string;
  category: CompetitionCategory;
  is_european: boolean;
  is_cup: boolean;
  kickoff_utc: string;
  venue: string | null;
  home_team: {
    display_name: string;
    db_name: string;
    logo_url: string | null;
    domestic_league: string;
  };
  away_team: {
    display_name: string;
    db_name: string;
    logo_url: string | null;
    domestic_league: string;
  };
  market_key: MarketGroupKey;
  market_name: string;
  best_pick: string;
  probability: number;
  probability_pct: number;
  fair_odds: number | null;
  expected_goals: string;
  expected_corners: number;
  expected_bookings: number;
  rivalry_name: string | null;
  is_sufficient_data: boolean;
}

export interface DailyTopDayBucket {
  date: string;
  total_matches_scanned: number;
  top_picks: DailyTopPickItem[];
}

const VALID_MARKET_KEYS = new Set<MarketGroupKey>([
  'MATCH_RESULT_1X2',
  'DOUBLE_CHANCE',
  'GOALS_OVER_UNDER',
  'BTTS',
  'FIRST_HALF_OVER_UNDER',
  'BOOKINGS_OVER_UNDER',
  'CORNERS_OVER_UNDER',
]);

const ACTIONABLE_MAX_PROB = 0.87; // fair odds >= ~1.15
const DAILY_TOP_CACHE_TTL_MS = 10 * 60 * 1000;

function sanitizeTeamFilter(name: string): string {
  return name.trim().replace(/[,%()]/g, '');
}

function parseAsOfDate(raw?: string, kickoffUtc?: string): { isoDate: string; ms: number } {
  if (raw && raw.trim() !== '') {
    const trimmed = raw.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      throw new BadRequestException(`Invalid as_of date '${raw}'. Expected YYYY-MM-DD.`);
    }
    const ms = Date.parse(`${trimmed}T00:00:00.000Z`);
    if (!Number.isFinite(ms)) {
      throw new BadRequestException(`Invalid as_of date '${raw}'.`);
    }
    return { isoDate: trimmed, ms };
  }
  if (kickoffUtc && kickoffUtc.trim() !== '') {
    const ms = Date.parse(kickoffUtc.trim());
    if (Number.isFinite(ms)) {
      return { isoDate: new Date(ms).toISOString().slice(0, 10), ms };
    }
  }
  const now = new Date();
  const isoDate = now.toISOString().slice(0, 10);
  return { isoDate, ms: Date.parse(`${isoDate}T23:59:59.999Z`) };
}

function parseLastN(raw?: string): number {
  if (!raw || raw.trim() === '') return DEFAULT_LAST_N;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < MIN_LAST_N || n > MAX_LAST_N) {
    throw new BadRequestException(
      `Invalid last_n '${raw}'. Must be an integer between ${MIN_LAST_N} and ${MAX_LAST_N}.`,
    );
  }
  return n;
}

function daysBetween(asOfMs: number, matchDateStr: string): number {
  const matchMs = Date.parse(`${matchDateStr}T00:00:00.000Z`);
  if (!Number.isFinite(matchMs)) return 0;
  return Math.max(0, (asOfMs - matchMs) / 86_400_000);
}

function blendMatrices(matA: number[][], matB: number[][], weightB: number): number[][] {
  const wB = clamp(weightB, 0, 1);
  const wA = 1 - wB;
  const size = matA.length;
  const out: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  let total = 0;
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      const val = wA * matA[x][y] + wB * matB[x][y];
      out[x][y] = val;
      total += val;
    }
  }
  if (total > 0) {
    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        out[x][y] /= total;
      }
    }
  }
  return out;
}

function expectedGoalsFromMatrix(matrix: number[][]): { home: number; away: number } {
  let home = 0;
  let away = 0;
  for (let x = 0; x < matrix.length; x++) {
    for (let y = 0; y < matrix[x].length; y++) {
      home += x * matrix[x][y];
      away += y * matrix[x][y];
    }
  }
  return { home, away };
}

function computeRestFactor(homeRestDays: number | null, awayRestDays: number | null): {
  homeMultiplier: number;
  awayMultiplier: number;
} {
  if (homeRestDays === null || awayRestDays === null) {
    return { homeMultiplier: 1.0, awayMultiplier: 1.0 };
  }
  // Only adjust when rest values look like active-season turnaround (<= 14 days)
  if (homeRestDays > 14 && awayRestDays > 14) {
    return { homeMultiplier: 1.0, awayMultiplier: 1.0 };
  }
  let homeMult = 1.0;
  let awayMult = 1.0;

  if (homeRestDays <= 3 && awayRestDays >= 6) {
    homeMult = 0.97;
    awayMult = 1.02;
  } else if (awayRestDays <= 3 && homeRestDays >= 6) {
    awayMult = 0.97;
    homeMult = 1.02;
  } else if (homeRestDays <= 3 && awayRestDays <= 3) {
    // Both fatigued from midweek fixtures -> slightly lower tempo
    homeMult = 0.985;
    awayMult = 0.985;
  }

  return { homeMultiplier: homeMult, awayMultiplier: awayMult };
}

function parseOptionalNonNegInt(raw?: string, name?: string): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 200) {
    throw new BadRequestException(`Invalid integer for '${name}': '${raw}'.`);
  }
  return n;
}

@Injectable()
export class PredictionsService {
  private readonly leagueContextCache = new Map<string, CacheEntry<RawMatchRow[]>>();
  private readonly leagueBundleCache = new Map<string, CacheEntry<LeagueFittedBundle>>();
  private readonly dailyTopCache = new Map<string, CacheEntry<Record<string, unknown>>>();

  constructor(
    private readonly supabase: SupabaseService,
    private readonly injuriesService: InjuriesService,
    private readonly coachesService: CoachesService,
    private readonly fixturesService: FixturesService,
  ) {}

  private async fetchLeagueContextMatches(
    leagueCode: string,
    explicitAsOf: boolean,
    asOfDate: string,
  ): Promise<RawMatchRow[]> {
    const cacheKey = `${leagueCode}:${explicitAsOf ? asOfDate : 'latest'}`;
    const cached = !explicitAsOf ? this.leagueContextCache.get(cacheKey) : undefined;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const client = this.supabase.getClient();
    let q = client
      .from('matches')
      .select(MATCH_SELECT_COLUMNS)
      .eq('league_code', leagueCode)
      .not('fthg', 'is', null)
      .not('ftag', 'is', null);

    if (explicitAsOf) {
      q = q.lt('match_date', asOfDate);
    }

    const { data, error } = await q
      .order('match_date', { ascending: false })
      .order('match_id', { ascending: false })
      .limit(LEAGUE_CONTEXT_LIMIT);

    if (error) {
      throw new Error(error.message);
    }

    const rows = (data ?? []) as unknown as RawMatchRow[];
    if (!explicitAsOf) {
      this.leagueContextCache.set(cacheKey, {
        expiresAt: Date.now() + LEAGUE_CACHE_TTL_MS,
        value: rows,
      });
    }
    return rows;
  }

  async predictMatchup(params: PredictionQueryParams) {
    const t0 = Date.now();

    const rawHome = params.home_team?.trim();
    const rawAway = params.away_team?.trim();
    if (!rawHome || !rawAway) {
      throw new BadRequestException('Both home_team and away_team query parameters are required.');
    }
    if (rawHome.toLowerCase() === rawAway.toLowerCase()) {
      throw new BadRequestException('home_team and away_team must be different teams.');
    }

    const lastN = parseLastN(params.last_n);
    const explicitAsOf = Boolean(params.as_of && params.as_of.trim() !== '');
    const { isoDate: asOfDate, ms: asOfMs } = parseAsOfDate(params.as_of, params.kickoff_utc);
    const includeMatrix =
      params.include_score_matrix?.toLowerCase() === 'true' || params.include_score_matrix === '1';
    const includeInjuries =
      !explicitAsOf && params.include_injuries?.toLowerCase() !== 'false';

    const safeHome = sanitizeTeamFilter(rawHome);
    const safeAway = sanitizeTeamFilter(rawAway);
    const rawLeagueParam = params.league?.trim().toUpperCase() || undefined;
    const rawCompetitionParam = params.competition?.trim().toUpperCase() || undefined;
    const competitionCode =
      rawCompetitionParam ||
      (rawLeagueParam && CUP_COMPETITION_CODES.has(rawLeagueParam)
        ? rawLeagueParam
        : undefined);
    const isCupMatch = Boolean(competitionCode && CUP_COMPETITION_CODES.has(competitionCode));
    const isDomesticCup = Boolean(competitionCode && DOMESTIC_CUP_CODES.has(competitionCode));
    // Never filter domestic `public.matches` by UEFA or domestic cup codes (matches live in domestic tiers)
    const leagueFilter =
      rawLeagueParam && !CUP_COMPETITION_CODES.has(rawLeagueParam)
        ? rawLeagueParam
        : undefined;
    const refereeParam = params.referee?.trim() || undefined;

    const client = this.supabase.getClient();

    // 1. Fetch Team A's last N matches, Team B's last N matches, and H2H meetings in parallel
    const buildTeamQuery = (team: string) => {
      let q = client
        .from('matches')
        .select(MATCH_SELECT_COLUMNS)
        .or(`home_team.ilike.${team},away_team.ilike.${team}`)
        .not('fthg', 'is', null)
        .not('ftag', 'is', null);
      if (leagueFilter) q = q.eq('league_code', leagueFilter);
      if (explicitAsOf) q = q.lt('match_date', asOfDate);
      return q
        .order('match_date', { ascending: false })
        .order('match_id', { ascending: false })
        .limit(lastN);
    };

    let h2hQuery = client
      .from('matches')
      .select(MATCH_SELECT_COLUMNS)
      .or(
        `and(home_team.ilike.${safeHome},away_team.ilike.${safeAway}),and(home_team.ilike.${safeAway},away_team.ilike.${safeHome})`,
      )
      .not('fthg', 'is', null)
      .not('ftag', 'is', null);
    if (leagueFilter) h2hQuery = h2hQuery.eq('league_code', leagueFilter);
    if (explicitAsOf) h2hQuery = h2hQuery.lt('match_date', asOfDate);
    h2hQuery = h2hQuery
      .order('match_date', { ascending: false })
      .order('match_id', { ascending: false })
      .limit(MAX_H2H_MATCHES);

    const [homeRes, awayRes, h2hRes] = await Promise.all([
      buildTeamQuery(safeHome),
      buildTeamQuery(safeAway),
      h2hQuery,
    ]);

    if (homeRes.error) throw new Error(homeRes.error.message);
    if (awayRes.error) throw new Error(awayRes.error.message);
    if (h2hRes.error) throw new Error(h2hRes.error.message);

    const homeRows = (homeRes.data ?? []) as unknown as RawMatchRow[];
    const awayRows = (awayRes.data ?? []) as unknown as RawMatchRow[];
    const h2hRows = (h2hRes.data ?? []) as unknown as RawMatchRow[];

    if (homeRows.length === 0) {
      throw new NotFoundException(
        `No matches found for home_team '${rawHome}'. Use GET /teams?q=${rawHome} to check exact names.`,
      );
    }
    if (awayRows.length === 0) {
      throw new NotFoundException(
        `No matches found for away_team '${rawAway}'. Use GET /teams?q=${rawAway} to check exact names.`,
      );
    }

    const resolveCanonical = (rows: RawMatchRow[], queryLower: string) => {
      const latest = rows[0];
      const canonical =
        latest.home_team.toLowerCase() === queryLower ? latest.home_team : latest.away_team;
      return { canonical, league: latest.league_code };
    };

    const homeInfo = resolveCanonical(homeRows, rawHome.toLowerCase());
    const awayInfo = resolveCanonical(awayRows, rawAway.toLowerCase());
    const homeTeam = homeInfo.canonical;
    const awayTeam = awayInfo.canonical;
    const crossLeague = homeInfo.league !== awayInfo.league;

    // 2. Fetch full-league context for accurate strength-of-schedule estimation
    //    (RAM-cached per league, zero DB writes) + optional ESPN live injuries & odds in parallel
    const [homeLeagueRows, awayLeagueRows] = await Promise.all([
      this.fetchLeagueContextMatches(homeInfo.league, explicitAsOf, asOfDate).catch(() => []),
      crossLeague
        ? this.fetchLeagueContextMatches(awayInfo.league, explicitAsOf, asOfDate).catch(() => [])
        : Promise.resolve([] as RawMatchRow[]),
    ]);

    // Deduplicate all matches (full-league opponent graph + Team A's last N + Team B's last N + H2H)
    const matchMap = new Map<number, RawMatchRow>();
    for (const r of homeLeagueRows) matchMap.set(r.match_id, r);
    for (const r of awayLeagueRows) matchMap.set(r.match_id, r);
    for (const r of homeRows) matchMap.set(r.match_id, r);
    for (const r of awayRows) matchMap.set(r.match_id, r);
    for (const r of h2hRows) matchMap.set(r.match_id, r);

    const uniqueMatches = [...matchMap.values()];
    const knownTeamsSet = new Set<string>();
    for (const m of uniqueMatches) {
      knownTeamsSet.add(m.home_team);
      knownTeamsSet.add(m.away_team);
    }

    const [enrichment, homeCoachInfo, awayCoachInfo] = await Promise.all([
      includeInjuries
        ? this.injuriesService.getMatchEnrichment({
            homeTeam,
            awayTeam,
            homeLeague: homeInfo.league,
            awayLeague: awayInfo.league,
            competitionCode,
            knownDbTeams: [...knownTeamsSet],
            espnEventId: params.espn_event_id?.trim() || undefined,
          })
        : Promise.resolve(null as MatchEnrichmentResult | null),
      this.coachesService.resolveCoach({
        team: homeTeam,
        leagueCode: homeInfo.league,
        knownDbTeams: [...knownTeamsSet],
        overrideName: params.home_coach,
        skipLiveLookup: explicitAsOf || !includeInjuries,
      }),
      this.coachesService.resolveCoach({
        team: awayTeam,
        leagueCode: awayInfo.league,
        knownDbTeams: [...knownTeamsSet],
        overrideName: params.away_coach,
        skipLiveLookup: explicitAsOf || !includeInjuries,
      }),
    ]);

    const manualHomeW = parseOptionalNonNegInt(params.coach_h2h_home_wins, 'coach_h2h_home_wins');
    const manualDraws = parseOptionalNonNegInt(params.coach_h2h_draws, 'coach_h2h_draws');
    const manualAwayW = parseOptionalNonNegInt(params.coach_h2h_away_wins, 'coach_h2h_away_wins');
    const hasManualCoachH2H =
      manualHomeW !== undefined || manualDraws !== undefined || manualAwayW !== undefined;

    const coachH2H = this.coachesService.evaluateCoachH2H({
      homeTeam,
      awayTeam,
      homeCoach: homeCoachInfo,
      awayCoach: awayCoachInfo,
      h2hMatches: uniqueMatches,
      manualOverride: hasManualCoachH2H
        ? {
            homeWins: manualHomeW ?? 0,
            draws: manualDraws ?? 0,
            awayWins: manualAwayW ?? 0,
          }
        : undefined,
    });

    // 3. Build model inputs:
    //    - Continuous xG / shot-proxy blended goal targets for Dixon-Coles
    //    - Two-sided Home & Away corners and cards
    //    - Notice: NO double-counting of H2H inside fit weights!
    const ftInputs: DixonColesMatchInput[] = [];
    const h1Inputs: DixonColesMatchInput[] = [];
    const cornerInputs: TwoSidedCountMatchInput[] = [];
    const cardInputs: TwoSidedCountMatchInput[] = [];

    let xgMatchesUsed = 0;
    let shotProxyMatchesUsed = 0;
    let h1GoalRatioSum = 0;
    let h1GoalRatioDenom = 0;

    // League foul & referee card statistics for contextual card adjustment
    let leagueFoulsSum = 0;
    let leagueFoulsCount = 0;
    let leagueCardsSum = 0;
    let leagueCardsCount = 0;
    let refCardsSum = 0;
    let refCardsCount = 0;

    for (const m of uniqueMatches) {
      const daysAgo = daysBetween(asOfMs, m.match_date);

      if (m.fthg !== null && m.ftag !== null) {
        const homeTarget = computeBlendedGoalTarget({
          goals: m.fthg,
          xg: m.hxg ?? null,
          shots: m.home_shots ?? null,
          sot: m.home_sot ?? null,
        });
        const awayTarget = computeBlendedGoalTarget({
          goals: m.ftag,
          xg: m.axg ?? null,
          shots: m.away_shots ?? null,
          sot: m.away_sot ?? null,
        });

        if (homeTarget.usedXg || awayTarget.usedXg) xgMatchesUsed += 1;
        else if (homeTarget.usedShotProxy || awayTarget.usedShotProxy) shotProxyMatchesUsed += 1;

        ftInputs.push({
          homeTeam: m.home_team,
          awayTeam: m.away_team,
          homeGoals: m.fthg,
          awayGoals: m.ftag,
          effHomeGoals: homeTarget.effectiveGoals,
          effAwayGoals: awayTarget.effectiveGoals,
          daysAgo,
        });

        if (m.hthg !== null && m.htag !== null) {
          h1Inputs.push({
            homeTeam: m.home_team,
            awayTeam: m.away_team,
            homeGoals: m.hthg,
            awayGoals: m.htag,
            daysAgo,
          });
          h1GoalRatioSum += m.hthg + m.htag;
          h1GoalRatioDenom += m.fthg + m.ftag;
        }
      }

      if (m.home_corners !== null && m.away_corners !== null) {
        cornerInputs.push({
          homeTeam: m.home_team,
          awayTeam: m.away_team,
          homeCount: m.home_corners,
          awayCount: m.away_corners,
          daysAgo,
        });
      }

      if (
        m.home_yellows !== null &&
        m.away_yellows !== null &&
        m.home_reds !== null &&
        m.away_reds !== null
      ) {
        const hc = m.home_yellows + m.home_reds;
        const ac = m.away_yellows + m.away_reds;
        cardInputs.push({
          homeTeam: m.home_team,
          awayTeam: m.away_team,
          homeCount: hc,
          awayCount: ac,
          daysAgo,
        });

        leagueCardsSum += hc + ac;
        leagueCardsCount += 1;

        if (
          refereeParam &&
          m.referee &&
          m.referee.toLowerCase().includes(refereeParam.toLowerCase())
        ) {
          refCardsSum += hc + ac;
          refCardsCount += 1;
        }
      }

      if (m.home_fouls !== null && m.away_fouls !== null) {
        leagueFoulsSum += m.home_fouls + m.away_fouls;
        leagueFoulsCount += 2; // per team-match
      }
    }

    // 4. Fit upgraded statistical models
    const ftModel = new DixonColesModel({
      xi: DECAY_XI_GOALS,
      maxGoals: 10,
      l2Reg: uniqueMatches.length >= 200 ? 0.1 : 0.2,
      homeBonusReg: 2.0,
    }).fit(ftInputs);

    const rawFtExp = ftModel.predictExpectedGoals(homeTeam, awayTeam);

    // 5. Rest days & fatigue adjustment
    const homeRestDays =
      homeRows[0]?.match_date ? Math.round(daysBetween(asOfMs, homeRows[0].match_date)) : null;
    const awayRestDays =
      awayRows[0]?.match_date ? Math.round(daysBetween(asOfMs, awayRows[0].match_date)) : null;
    const restAdj = computeRestFactor(homeRestDays, awayRestDays);

    // 5b. Evaluate Rivalry / Derby profile (curated Top 10 UEFA derbies + H2H disciplinary heat)
    const leagueAvgCardsPre = leagueCardsCount > 0 ? leagueCardsSum / leagueCardsCount : 4.0;
    const h2hCardValsPre: number[] = [];
    for (const m of h2hRows) {
      if (
        m.home_yellows !== null &&
        m.away_yellows !== null &&
        m.home_reds !== null &&
        m.away_reds !== null
      ) {
        h2hCardValsPre.push(m.home_yellows + m.away_yellows + m.home_reds + m.away_reds);
      }
    }
    const h2hAvgCardsPre =
      h2hCardValsPre.length > 0
        ? h2hCardValsPre.reduce((a, b) => a + b, 0) / h2hCardValsPre.length
        : null;

    const rivalry = evaluateRivalry({
      homeTeam,
      awayTeam,
      h2hMeetings: h2hRows.length,
      h2hAvgCards: h2hAvgCardsPre,
      leagueAvgCards: leagueAvgCardsPre,
    });

    // 6. Apply injury impact multipliers, rest multipliers, coach H2H edge, UEFA cross-league prior, and derby parity compression
    const homeInjAtt = enrichment?.home_injuries.attack_multiplier ?? 1.0;
    const homeInjDef = enrichment?.home_injuries.defense_vulnerability_multiplier ?? 1.0;
    const awayInjAtt = enrichment?.away_injuries.attack_multiplier ?? 1.0;
    const awayInjDef = enrichment?.away_injuries.defense_vulnerability_multiplier ?? 1.0;

    let leagueStrengthHomeMult = 1.0;
    let leagueStrengthAwayMult = 1.0;
    if (crossLeague) {
      const sHome = LEAGUE_STRENGTH_PRIOR[homeInfo.league] ?? 0;
      const sAway = LEAGUE_STRENGTH_PRIOR[awayInfo.league] ?? 0;
      const diff = sHome - sAway;
      leagueStrengthHomeMult = clamp(Math.exp(diff), 0.6, 1.65);
      leagueStrengthAwayMult = clamp(Math.exp(-diff), 0.6, 1.65);
    }

    let adjLambda = clamp(
      rawFtExp.lambda *
        restAdj.homeMultiplier *
        homeInjAtt *
        awayInjDef *
        coachH2H.home_goal_multiplier *
        leagueStrengthHomeMult,
      0.15,
      5.5,
    );
    let adjMu = clamp(
      rawFtExp.mu *
        restAdj.awayMultiplier *
        awayInjAtt *
        homeInjDef *
        coachH2H.away_goal_multiplier *
        leagueStrengthAwayMult,
      0.15,
      5.5,
    );

    // Derby & domestic-cup rotation parity compression: in fierce rivalries or domestic cups,
    // form/tier gaps tighten slightly toward parity
    const totalParityCompression = clamp(
      rivalry.adjustments.parity_compression +
        (isDomesticCup ? DOMESTIC_CUP_PARITY_COMPRESSION : 0),
      0,
      0.22,
    );
    if (totalParityCompression > 0) {
      const c = totalParityCompression;
      const geoMean = Math.sqrt(adjLambda * adjMu);
      adjLambda = clamp((1 - c) * adjLambda + c * geoMean, 0.15, 5.5);
      adjMu = clamp((1 - c) * adjMu + c * geoMean, 0.15, 5.5);
    }

    const effectiveFtRho = clamp(ftModel.rho + rivalry.adjustments.rho_shift, -0.2, 0.2);
    let ftScoreMatrix = buildDixonColesMatrix(adjLambda, adjMu, effectiveFtRho, 10);

    // 7. Coherent First-Half (1H) Goal Model anchored to league 1H/FT goal share
    const leagueH1Share =
      h1GoalRatioDenom > 20 ? clamp(h1GoalRatioSum / h1GoalRatioDenom, 0.35, 0.52) : 0.44;
    let h1Lambda = adjLambda * leagueH1Share;
    let h1Mu = adjMu * leagueH1Share;
    let h1Rho = 0;

    if (h1Inputs.length >= 20) {
      const h1Model = new DixonColesModel({
        xi: DECAY_XI_GOALS,
        maxGoals: 6,
        l2Reg: uniqueMatches.length >= 200 ? 0.15 : 0.25,
        homeBonusReg: 2.5,
      }).fit(h1Inputs);
      const rawH1 = h1Model.predictExpectedGoals(homeTeam, awayTeam);
      // Blend 60% direct 1H model (with rest/injury ratio) + 40% FT-anchored 1H share for coherence
      const lamScale = adjLambda / Math.max(rawFtExp.lambda, 0.1);
      const muScale = adjMu / Math.max(rawFtExp.mu, 0.1);
      h1Lambda = 0.6 * (rawH1.lambda * lamScale) + 0.4 * (adjLambda * leagueH1Share);
      h1Mu = 0.6 * (rawH1.mu * muScale) + 0.4 * (adjMu * leagueH1Share);
      h1Rho = h1Model.rho;
    }
    let h1ScoreMatrix = buildDixonColesMatrix(h1Lambda, h1Mu, h1Rho, 6);

    // 8. Two-Sided Contextual Count Models for Corners & Cards
    const cornerModel = new TwoSidedCountModel({
      xi: DECAY_XI_PROPS,
      fallbackMean: 9.5,
      l2Reg: uniqueMatches.length >= 200 ? 0.15 : 0.25,
      logMuBounds: [-0.5, 2.7],
    }).fit(cornerInputs);

    const cardModel = new TwoSidedCountModel({
      xi: DECAY_XI_PROPS,
      fallbackMean: 4.0,
      l2Reg: uniqueMatches.length >= 200 ? 0.15 : 0.25,
      logMuBounds: [-1.2, 2.0],
    }).fit(cardInputs);

    // 9. Venue-Adjusted H2H Summary & Single Clean Empirical-Bayes Blending (No Double-Counting)
    let h2hHomeWins = 0;
    let h2hDraws = 0;
    let h2hAwayWins = 0;
    let h2hWeightSum = 0;
    let h2hHomeGoalsW = 0;
    let h2hAwayGoalsW = 0;
    let h2hH1WeightSum = 0;
    let h2hH1HomeGoalsW = 0;
    let h2hH1AwayGoalsW = 0;
    let h2hCornerWeightSum = 0;
    let h2hHomeCornersW = 0;
    let h2hAwayCornersW = 0;
    let h2hCardWeightSum = 0;
    let h2hHomeCardsW = 0;
    let h2hAwayCardsW = 0;

    const h2hTotalGoalsList: number[] = [];
    const h2hTotalCornersList: number[] = [];
    const h2hTotalCardsList: number[] = [];

    const homeAdvFactor = Math.exp(clamp(ftModel.gamma * 0.5, 0, 0.35));

    for (const m of h2hRows) {
      if (m.fthg === null || m.ftag === null) continue;
      const teamAIsHome = m.home_team.toLowerCase() === homeTeam.toLowerCase();
      const goalsA = teamAIsHome ? m.fthg : m.ftag;
      const goalsB = teamAIsHome ? m.ftag : m.fthg;

      if (goalsA > goalsB) h2hHomeWins += 1;
      else if (goalsA === goalsB) h2hDraws += 1;
      else h2hAwayWins += 1;

      h2hTotalGoalsList.push(goalsA + goalsB);

      const daysAgo = daysBetween(asOfMs, m.match_date);
      // Same-venue H2H gets full weight; reverse-venue gets 0.75 weight + venue adjustment
      const venueWeight = teamAIsHome ? 1.0 : 0.75;
      const w = Math.exp(-H2H_DECAY_XI * daysAgo) * venueWeight;

      const adjGoalsA = teamAIsHome ? goalsA : goalsA * homeAdvFactor;
      const adjGoalsB = teamAIsHome ? goalsB : goalsB / homeAdvFactor;

      h2hWeightSum += w;
      h2hHomeGoalsW += w * adjGoalsA;
      h2hAwayGoalsW += w * adjGoalsB;

      if (m.hthg !== null && m.htag !== null) {
        const h1A = teamAIsHome ? m.hthg : m.htag;
        const h1B = teamAIsHome ? m.htag : m.hthg;
        h2hH1WeightSum += w;
        h2hH1HomeGoalsW += w * (teamAIsHome ? h1A : h1A * homeAdvFactor);
        h2hH1AwayGoalsW += w * (teamAIsHome ? h1B : h1B / homeAdvFactor);
      }

      if (m.home_corners !== null && m.away_corners !== null) {
        h2hTotalCornersList.push(m.home_corners + m.away_corners);
        const cA = teamAIsHome ? m.home_corners : m.away_corners;
        const cB = teamAIsHome ? m.away_corners : m.home_corners;
        h2hCornerWeightSum += w;
        h2hHomeCornersW += w * cA;
        h2hAwayCornersW += w * cB;
      }

      if (
        m.home_yellows !== null &&
        m.away_yellows !== null &&
        m.home_reds !== null &&
        m.away_reds !== null
      ) {
        const kHome = m.home_yellows + m.home_reds;
        const kAway = m.away_yellows + m.away_reds;
        h2hTotalCardsList.push(kHome + kAway);
        const kA = teamAIsHome ? kHome : kAway;
        const kB = teamAIsHome ? kAway : kHome;
        h2hCardWeightSum += w;
        h2hHomeCardsW += w * kA;
        h2hAwayCardsW += w * kB;
      }
    }

    const effectiveMaxH2h = MAX_H2H_BLEND + rivalry.adjustments.h2h_cap_bonus;
    const h2hBlendWeight =
      h2hWeightSum > 0
        ? Math.min(effectiveMaxH2h, effectiveMaxH2h * (h2hWeightSum / (h2hWeightSum + 4.0)))
        : 0;

    if (h2hBlendWeight > 0) {
      const h2hLam = clamp(h2hHomeGoalsW / h2hWeightSum, 0.2, 4.5);
      const h2hMu = clamp(h2hAwayGoalsW / h2hWeightSum, 0.2, 4.5);
      const h2hFtMatrix = buildDixonColesMatrix(h2hLam, h2hMu, effectiveFtRho, 10);
      ftScoreMatrix = blendMatrices(ftScoreMatrix, h2hFtMatrix, h2hBlendWeight);
    }

    if (h2hH1WeightSum > 0) {
      const wH1 = Math.min(
        MAX_H2H_BLEND,
        MAX_H2H_BLEND * (h2hH1WeightSum / (h2hH1WeightSum + 4.0)),
      );
      const h2hH1Lam = clamp(h2hH1HomeGoalsW / h2hH1WeightSum, 0.05, 2.5);
      const h2hH1Mu = clamp(h2hH1AwayGoalsW / h2hH1WeightSum, 0.05, 2.5);
      const h2hH1Matrix = buildDixonColesMatrix(h2hH1Lam, h2hH1Mu, h1Rho, 6);
      h1ScoreMatrix = blendMatrices(h1ScoreMatrix, h2hH1Matrix, wH1);
    }

    // 10. Compute Two-Sided Expected Corners & Cards with Contextual Modifiers
    const cornerPair = cornerModel.predictExpectedPair(homeTeam, awayTeam);
    let expHomeCorners = cornerPair.homeExpected;
    let expAwayCorners = cornerPair.awayExpected;
    if (h2hCornerWeightSum > 0) {
      const wC = Math.min(
        MAX_H2H_BLEND,
        MAX_H2H_BLEND * (h2hCornerWeightSum / (h2hCornerWeightSum + 4.0)),
      );
      expHomeCorners = (1 - wC) * expHomeCorners + wC * (h2hHomeCornersW / h2hCornerWeightSum);
      expAwayCorners = (1 - wC) * expAwayCorners + wC * (h2hAwayCornersW / h2hCornerWeightSum);
    }
    const expectedCorners = expHomeCorners + expAwayCorners;

    const cardPair = cardModel.predictExpectedPair(homeTeam, awayTeam);
    let expHomeCards = cardPair.homeExpected;
    let expAwayCards = cardPair.awayExpected;
    if (h2hCardWeightSum > 0) {
      const wK = Math.min(
        MAX_H2H_BLEND,
        MAX_H2H_BLEND * (h2hCardWeightSum / (h2hCardWeightSum + 4.0)),
      );
      expHomeCards = (1 - wK) * expHomeCards + wK * (h2hHomeCardsW / h2hCardWeightSum);
      expAwayCards = (1 - wK) * expAwayCards + wK * (h2hAwayCardsW / h2hCardWeightSum);
    }

    // Contextual Cards Modifiers:
    // (a) Match competitiveness: tight matches produce more tactical fouls & cards
    let pHomeTmp = 0;
    let pAwayTmp = 0;
    for (let x = 0; x < ftScoreMatrix.length; x++) {
      for (let y = 0; y < ftScoreMatrix.length; y++) {
        if (x > y) pHomeTmp += ftScoreMatrix[x][y];
        else if (x < y) pAwayTmp += ftScoreMatrix[x][y];
      }
    }
    const closeness = 1 - Math.abs(pHomeTmp - pAwayTmp); // 1.0 = even match, 0.2 = heavy mismatch
    const closenessMult = clamp(0.95 + 0.08 * closeness, 0.95, 1.04);

    // (b) Team foul rate ratio vs league average (mild bounded factor)
    const leagueAvgFouls = leagueFoulsCount > 0 ? leagueFoulsSum / leagueFoulsCount : 11.5;
    const teamFoulAvg = (rows: RawMatchRow[], team: string) => {
      const vals: number[] = [];
      for (const r of rows.slice(0, 20)) {
        const f =
          r.home_team.toLowerCase() === team.toLowerCase() ? r.home_fouls : r.away_fouls;
        if (f !== null) vals.push(f);
      }
      return vals.length >= 5 ? vals.reduce((a, b) => a + b, 0) / vals.length : leagueAvgFouls;
    };
    const homeFoulMult = clamp(1 + 0.2 * (teamFoulAvg(homeRows, homeTeam) / leagueAvgFouls - 1), 0.92, 1.08);
    const awayFoulMult = clamp(1 + 0.2 * (teamFoulAvg(awayRows, awayTeam) / leagueAvgFouls - 1), 0.92, 1.08);

    // (c) Optional referee card factor (Empirical-Bayes shrunk toward league average)
    let refereeCardMultiplier = 1.0;
    const leagueAvgCards = leagueCardsCount > 0 ? leagueCardsSum / leagueCardsCount : 4.0;
    if (refereeParam && refCardsCount >= 3 && leagueAvgCards > 0) {
      const refAvg = refCardsSum / refCardsCount;
      const shrunk = (refCardsCount * refAvg + 8 * leagueAvgCards) / (refCardsCount + 8);
      refereeCardMultiplier = clamp(shrunk / leagueAvgCards, 0.85, 1.18);
    }

    expHomeCards = clamp(
      expHomeCards *
        closenessMult *
        homeFoulMult *
        refereeCardMultiplier *
        rivalry.adjustments.cards_multiplier,
      0.3,
      6.5,
    );
    expAwayCards = clamp(
      expAwayCards *
        closenessMult *
        awayFoulMult *
        refereeCardMultiplier *
        rivalry.adjustments.cards_multiplier,
      0.3,
      6.5,
    );
    const expectedCards = expHomeCards + expAwayCards;

    // 11. Derive all 7 grouped markets + full Over/Under ladders coherently
    const ftExpGoals = expectedGoalsFromMatrix(ftScoreMatrix);
    const h1ExpGoals = expectedGoalsFromMatrix(h1ScoreMatrix);

    const CORNER_LADDER = [6.5, 7.5, 8.5, 9.5, 10.5, 11.5];
    const BOOKING_LADDER = [2.5, 3.5, 4.5, 5.5];

    const cornersOverLines = CORNER_LADDER.map((line) => ({
      line,
      overProb: cornerModel.predictTotalOver(expHomeCorners, expAwayCorners, line),
    }));
    const bookingsOverLines = BOOKING_LADDER.map((line) => ({
      line,
      overProb: cardModel.predictTotalOver(expHomeCards, expAwayCards, line),
    }));

    const { markets, topPicks, topScorelines } = calculateMarkets({
      homeTeam,
      awayTeam,
      ftScoreMatrix,
      h1ScoreMatrix,
      expectedTotalGoals: ftExpGoals.home + ftExpGoals.away,
      expectedH1Goals: h1ExpGoals.home + h1ExpGoals.away,
      expectedBookings: expectedCards,
      expectedCorners,
      bookingsOverLines,
      cornersOverLines,
    });

    // Optional Model vs Market Odds edge comparison
    let marketOddsComparison: Record<string, unknown> | null = null;
    if (enrichment?.market_odds) {
      const mo = enrichment.market_odds;
      const m1x2 = markets.find((m) => m.market_key === 'MATCH_RESULT_1X2');
      const mGoals = markets.find((m) => m.market_key === 'GOALS_OVER_UNDER');
      const findPct = (
        outcomes: Array<{ label: string; probability_pct: number }> | undefined,
        match: string,
      ) => outcomes?.find((o) => o.label === match)?.probability_pct ?? null;

      const modelHome = findPct(m1x2?.outcomes, `${homeTeam} Win`);
      const modelDraw = findPct(m1x2?.outcomes, 'Draw');
      const modelAway = findPct(m1x2?.outcomes, `${awayTeam} Win`);
      const modelOver25 = mGoals?.lines?.find((l) => l.line === 2.5)?.over.probability_pct ?? null;

      marketOddsComparison = {
        provider: mo.provider,
        home_win:
          mo.home_win_pct !== null && modelHome !== null
            ? {
                model_pct: modelHome,
                market_implied_pct: mo.home_win_pct,
                edge_pct: roundTo(modelHome - mo.home_win_pct, 1),
              }
            : null,
        draw:
          mo.draw_pct !== null && modelDraw !== null
            ? {
                model_pct: modelDraw,
                market_implied_pct: mo.draw_pct,
                edge_pct: roundTo(modelDraw - mo.draw_pct, 1),
              }
            : null,
        away_win:
          mo.away_win_pct !== null && modelAway !== null
            ? {
                model_pct: modelAway,
                market_implied_pct: mo.away_win_pct,
                edge_pct: roundTo(modelAway - mo.away_win_pct, 1),
              }
            : null,
        over_2_5:
          mo.over_2_5_pct !== null && modelOver25 !== null
            ? {
                model_pct: modelOver25,
                market_implied_pct: mo.over_2_5_pct,
                edge_pct: roundTo(modelOver25 - mo.over_2_5_pct, 1),
              }
            : null,
      };
    }

    const isSufficientData = homeRows.length >= 10 && awayRows.length >= 10;
    const warnings: string[] = [];
    if (!isSufficientData) {
      warnings.push(
        `Low sample size (${homeTeam}: ${homeRows.length}, ${awayTeam}: ${awayRows.length} matches; recommended >= 10 each).`,
      );
    }
    if (crossLeague) {
      warnings.push(
        `Cross-league${competitionCode ? ` (${competitionCode})` : ''} matchup (${homeTeam} in ${homeInfo.league} vs ${awayTeam} in ${awayInfo.league}): league/tier-strength prior applied (${roundTo(leagueStrengthHomeMult, 2)}x / ${roundTo(leagueStrengthAwayMult, 2)}x).`,
      );
    }
    if (isDomesticCup) {
      warnings.push(
        `Domestic cup (${competitionCode}): markets priced for 90-minute regulation time with mild squad-rotation parity adjustment.`,
      );
    }

    const avgOrNull = (arr: number[]) =>
      arr.length ? roundTo(arr.reduce((a, b) => a + b, 0) / arr.length, 2) : null;

    const response: Record<string, unknown> = {
      matchup: {
        home_team: homeTeam,
        away_team: awayTeam,
        home_league: homeInfo.league,
        away_league: awayInfo.league,
        competition: competitionCode ?? (crossLeague ? null : homeInfo.league),
        cross_league: crossLeague,
        is_cup: isCupMatch,
        is_domestic_cup: isDomesticCup,
        as_of: asOfDate,
      },
      data_scope: {
        last_n_per_team: lastN,
        home_recent_matches: homeRows.length,
        away_recent_matches: awayRows.length,
        h2h_matches: h2hRows.length,
        league_context_matches: homeLeagueRows.length + awayLeagueRows.length,
        total_unique_matches_used: uniqueMatches.length,
        h2h_blend_weight_pct: roundTo(h2hBlendWeight * 100, 1),
        h2h_record: {
          home_wins: h2hHomeWins,
          draws: h2hDraws,
          away_wins: h2hAwayWins,
          avg_total_goals: avgOrNull(h2hTotalGoalsList),
          avg_total_corners: avgOrNull(h2hTotalCornersList),
          avg_total_cards: avgOrNull(h2hTotalCardsList),
        },
      },
      expected_stats: {
        home_goals: roundTo(ftExpGoals.home, 2),
        away_goals: roundTo(ftExpGoals.away, 2),
        total_goals: roundTo(ftExpGoals.home + ftExpGoals.away, 2),
        h1_total_goals: roundTo(h1ExpGoals.home + h1ExpGoals.away, 2),
        home_corners: roundTo(expHomeCorners, 2),
        away_corners: roundTo(expAwayCorners, 2),
        total_corners: roundTo(expectedCorners, 2),
        home_cards: roundTo(expHomeCards, 2),
        away_cards: roundTo(expAwayCards, 2),
        total_cards: roundTo(expectedCards, 2),
      },
      markets,
      top_picks: topPicks,
      top_scorelines: topScorelines,
      injuries: enrichment
        ? {
            source: enrichment.source,
            home: enrichment.home_injuries,
            away: enrichment.away_injuries,
          }
        : null,
      coach_h2h: coachH2H,
      rivalry,
      rest_days: {
        home_days: homeRestDays,
        away_days: awayRestDays,
        home_multiplier: restAdj.homeMultiplier,
        away_multiplier: restAdj.awayMultiplier,
      },
      market_odds_comparison: marketOddsComparison,
      model_diagnostics: {
        is_sufficient_data: isSufficientData,
        warnings,
        full_league_graph: homeLeagueRows.length > 0,
        xg_matches_used: xgMatchesUsed,
        shot_proxy_matches_used: shotProxyMatchesUsed,
        dixon_coles_gamma: roundTo(ftModel.gamma, 4),
        dixon_coles_rho: roundTo(ftModel.rho, 4),
        corner_model_type: cornerModel.modelType,
        card_model_type: cardModel.modelType,
        referee_card_multiplier: roundTo(refereeCardMultiplier, 3),
        compute_time_ms: Date.now() - t0,
      },
    };

    if (includeMatrix) {
      response.score_matrix = Array.from({ length: 6 }, (_, x) =>
        Array.from({ length: 6 }, (_, y) => roundTo(ftScoreMatrix[x][y] * 100, 2)),
      );
    }

    return response;
  }

  /**
   * Fits all statistical models for a single domestic league once and caches the bundle in RAM (10 min).
   * Used by GET /predictions/daily-top to score 50+ upcoming fixtures in milliseconds.
   */
  private async getOrFitLeagueBundle(
    leagueCode: string,
    asOfMs: number,
  ): Promise<LeagueFittedBundle | null> {
    const cached = this.leagueBundleCache.get(leagueCode);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const rows = await this.fetchLeagueContextMatches(leagueCode, false, '');
    if (rows.length < 10) return null;

    const ftInputs: DixonColesMatchInput[] = [];
    const h1Inputs: DixonColesMatchInput[] = [];
    const cornerInputs: TwoSidedCountMatchInput[] = [];
    const cardInputs: TwoSidedCountMatchInput[] = [];

    const teamMatchCounts = new Map<string, number>();
    const teamLatestDate = new Map<string, string>();
    const teamFoulsAcc = new Map<string, number[]>();
    const knownTeamsSet = new Set<string>();

    let h1GoalSum = 0;
    let ftGoalSum = 0;
    let foulsSum = 0;
    let foulsCnt = 0;
    let cardsSum = 0;
    let cardsCnt = 0;

    for (const m of rows) {
      const daysAgo = daysBetween(asOfMs, m.match_date);
      knownTeamsSet.add(m.home_team);
      knownTeamsSet.add(m.away_team);

      const hKey = m.home_team.toLowerCase();
      const aKey = m.away_team.toLowerCase();
      teamMatchCounts.set(hKey, (teamMatchCounts.get(hKey) ?? 0) + 1);
      teamMatchCounts.set(aKey, (teamMatchCounts.get(aKey) ?? 0) + 1);

      if (!teamLatestDate.has(hKey) || m.match_date > teamLatestDate.get(hKey)!) {
        teamLatestDate.set(hKey, m.match_date);
      }
      if (!teamLatestDate.has(aKey) || m.match_date > teamLatestDate.get(aKey)!) {
        teamLatestDate.set(aKey, m.match_date);
      }

      if (m.fthg !== null && m.ftag !== null) {
        const hT = computeBlendedGoalTarget({
          goals: m.fthg,
          xg: m.hxg ?? null,
          shots: m.home_shots ?? null,
          sot: m.home_sot ?? null,
        });
        const aT = computeBlendedGoalTarget({
          goals: m.ftag,
          xg: m.axg ?? null,
          shots: m.away_shots ?? null,
          sot: m.away_sot ?? null,
        });
        ftInputs.push({
          homeTeam: m.home_team,
          awayTeam: m.away_team,
          homeGoals: m.fthg,
          awayGoals: m.ftag,
          effHomeGoals: hT.effectiveGoals,
          effAwayGoals: aT.effectiveGoals,
          daysAgo,
        });

        if (m.hthg !== null && m.htag !== null) {
          h1Inputs.push({
            homeTeam: m.home_team,
            awayTeam: m.away_team,
            homeGoals: m.hthg,
            awayGoals: m.htag,
            daysAgo,
          });
          h1GoalSum += m.hthg + m.htag;
          ftGoalSum += m.fthg + m.ftag;
        }
      }

      if (m.home_corners !== null && m.away_corners !== null) {
        cornerInputs.push({
          homeTeam: m.home_team,
          awayTeam: m.away_team,
          homeCount: m.home_corners,
          awayCount: m.away_corners,
          daysAgo,
        });
      }

      if (
        m.home_yellows !== null &&
        m.away_yellows !== null &&
        m.home_reds !== null &&
        m.away_reds !== null
      ) {
        const hc = m.home_yellows + m.home_reds;
        const ac = m.away_yellows + m.away_reds;
        cardInputs.push({
          homeTeam: m.home_team,
          awayTeam: m.away_team,
          homeCount: hc,
          awayCount: ac,
          daysAgo,
        });
        cardsSum += hc + ac;
        cardsCnt += 1;
      }

      if (m.home_fouls !== null && m.away_fouls !== null) {
        foulsSum += m.home_fouls + m.away_fouls;
        foulsCnt += 2;
        const hf = teamFoulsAcc.get(hKey) ?? [];
        if (hf.length < 20) hf.push(m.home_fouls);
        teamFoulsAcc.set(hKey, hf);
        const af = teamFoulsAcc.get(aKey) ?? [];
        if (af.length < 20) af.push(m.away_fouls);
        teamFoulsAcc.set(aKey, af);
      }
    }

    const l2 = rows.length >= 200 ? 0.1 : 0.2;
    const ftModel = new DixonColesModel({
      xi: DECAY_XI_GOALS,
      maxGoals: 10,
      l2Reg: l2,
      homeBonusReg: 2.0,
    }).fit(ftInputs);

    const h1Model =
      h1Inputs.length >= 20
        ? new DixonColesModel({
            xi: DECAY_XI_GOALS,
            maxGoals: 6,
            l2Reg: rows.length >= 200 ? 0.15 : 0.25,
            homeBonusReg: 2.5,
          }).fit(h1Inputs)
        : null;

    const cornerModel = new TwoSidedCountModel({
      xi: DECAY_XI_PROPS,
      fallbackMean: 9.5,
      l2Reg: rows.length >= 200 ? 0.15 : 0.25,
      logMuBounds: [-0.5, 2.7],
    }).fit(cornerInputs);

    const cardModel = new TwoSidedCountModel({
      xi: DECAY_XI_PROPS,
      fallbackMean: 4.0,
      l2Reg: rows.length >= 200 ? 0.15 : 0.25,
      logMuBounds: [-1.2, 2.0],
    }).fit(cardInputs);

    const leagueAvgFouls = foulsCnt > 0 ? foulsSum / foulsCnt : 11.5;
    const teamRecentFouls = new Map<string, number>();
    for (const [k, vals] of teamFoulsAcc.entries()) {
      teamRecentFouls.set(
        k,
        vals.length >= 5 ? vals.reduce((a, b) => a + b, 0) / vals.length : leagueAvgFouls,
      );
    }

    const bundle: LeagueFittedBundle = {
      leagueCode,
      matches: rows,
      knownTeams: [...knownTeamsSet],
      teamMatchCounts,
      teamLatestDate,
      teamRecentFouls,
      ftModel,
      h1Model,
      cornerModel,
      cardModel,
      leagueH1Share: ftGoalSum > 20 ? clamp(h1GoalSum / ftGoalSum, 0.35, 0.52) : 0.44,
      leagueAvgFouls,
      leagueAvgCards: cardsCnt > 0 ? cardsSum / cardsCnt : 4.0,
    };

    this.leagueBundleCache.set(leagueCode, {
      expiresAt: Date.now() + LEAGUE_CACHE_TTL_MS,
      value: bundle,
    });
    return bundle;
  }

  private selectBestMarketForDailyTop(
    markets: MarketGroupPrediction[],
    mode: 'actionable' | 'raw',
    marketFilter?: MarketGroupKey,
  ): {
    market_key: MarketGroupKey;
    market_name: string;
    best_pick: string;
    probability: number;
    probability_pct: number;
    fair_odds: number | null;
  } {
    const scoped = marketFilter
      ? markets.filter((m) => m.market_key === marketFilter)
      : markets;

    type Candidate = {
      market_key: MarketGroupKey;
      market_name: string;
      best_pick: string;
      probability: number;
      probability_pct: number;
      fair_odds: number | null;
    };

    const allCandidates: Candidate[] = [];
    for (const m of scoped) {
      if (m.type === 'outcomes' && m.outcomes) {
        const best = m.outcomes[0];
        if (best) {
          allCandidates.push({
            market_key: m.market_key,
            market_name: m.market_name,
            best_pick: best.label,
            probability: best.probability,
            probability_pct: best.probability_pct,
            fair_odds: best.fair_odds,
          });
        }
      } else if (m.type === 'over_under_ladder' && m.lines) {
        for (const l of m.lines) {
          allCandidates.push({
            market_key: m.market_key,
            market_name: m.market_name,
            best_pick: l.best_label,
            probability: l.best_probability,
            probability_pct: l.best_probability_pct,
            fair_odds: l.best_fair_odds,
          });
        }
      }
    }

    if (mode === 'actionable') {
      const sweet = allCandidates.filter((c) => c.probability <= ACTIONABLE_MAX_PROB);
      if (sweet.length > 0) {
        return sweet.sort((a, b) => b.probability - a.probability)[0];
      }
      return allCandidates.sort((a, b) => a.probability - b.probability)[0];
    }

    return allCandidates.sort((a, b) => b.probability - a.probability)[0];
  }

  /**
   * Batch scanner: evaluates upcoming matches across UEFA + Top 10 leagues by fitting each
   * domestic league ONCE (cached in RAM), returning the Top N most probable markets per day.
   */
  async getDailyTopPicks(params: DailyTopQueryParams) {
    const t0 = Date.now();
    const days = params.days ? Number(params.days) : 7;
    if (!Number.isInteger(days) || days < 1 || days > 14) {
      throw new BadRequestException("Invalid 'days' parameter. Must be an integer between 1 and 14.");
    }
    const limit = params.limit ? Number(params.limit) : 10;
    if (!Number.isInteger(limit) || limit < 1 || limit > 30) {
      throw new BadRequestException("Invalid 'limit' parameter. Must be an integer between 1 and 30.");
    }

    const mode = (params.mode || 'actionable').toLowerCase() as 'actionable' | 'raw';
    if (mode !== 'actionable' && mode !== 'raw') {
      throw new BadRequestException("Invalid 'mode'. Allowed: 'actionable' or 'raw'.");
    }

    const marketFilter = params.market?.trim().toUpperCase() as MarketGroupKey | undefined;
    if (marketFilter && !VALID_MARKET_KEYS.has(marketFilter)) {
      throw new BadRequestException(
        `Invalid 'market' filter '${marketFilter}'. Allowed: ${[...VALID_MARKET_KEYS].join(', ')}`,
      );
    }

    const fresh = params.fresh?.toLowerCase() === 'true' || params.fresh === '1';
    const leagueParam = params.league?.trim().toUpperCase() || '';
    const categoryParam = params.category?.trim().toLowerCase() || '';

    const cacheKey = `${days}|${limit}|${mode}|${marketFilter || 'ALL'}|${leagueParam || 'ALL'}|${categoryParam || 'ALL'}`;
    const cached = !fresh ? this.dailyTopCache.get(cacheKey) : undefined;
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.value, cached: true };
    }

    if (fresh) {
      this.leagueBundleCache.clear();
    }

    // 1. Fetch upcoming fixtures (reuses 10-min FixturesService cache unless fresh=true)
    const fixturesRes = await this.fixturesService.getUpcomingFixtures({
      league: leagueParam || undefined,
      category: categoryParam || undefined,
      days: String(days),
      include_live: 'true',
      fresh: fresh ? 'true' : undefined,
    });

    const eligibleFixtures = fixturesRes.fixtures.filter(
      (f) => f.home_team.db_matched && f.away_team.db_matched,
    );

    if (eligibleFixtures.length === 0) {
      return {
        window_days: days,
        limit_per_day: limit,
        mode,
        market_filter: marketFilter ?? null,
        cached: false,
        total_fixtures_scanned: 0,
        compute_time_ms: Date.now() - t0,
        days: [] as DailyTopDayBucket[],
      };
    }

    // 2. Map teams to all domestic leagues they have played in so UEFA cups, domestic cups,
    //    and promoted/relegated teams resolve accurately to their latest domestic league bundle
    const teamToLeagues = new Map<string, string[]>();
    const hasCup = eligibleFixtures.some((f) => f.is_european || f.is_cup);
    if (this.supabase.isConfigured()) {
      const client = this.supabase.getClient();
      if (typeof client.rpc === 'function') {
        try {
          const { data: dirRows } = await client.rpc('get_teams_directory', {
            p_leagues: null,
            p_seasons: null,
            p_search: null,
          });
          for (const row of (dirRows ?? []) as Array<{ team: string; league_code: string }>) {
            const key = row.team.toLowerCase();
            const existing = teamToLeagues.get(key) ?? [];
            if (!existing.includes(row.league_code)) {
              existing.push(row.league_code);
              teamToLeagues.set(key, existing);
            }
          }
        } catch {
          // Proceed with fixture league codes if directory RPC is unavailable
        }
      }
    }

    const neededLeagues = new Set<string>();
    for (const f of eligibleFixtures) {
      if (!f.is_european && !f.is_cup) {
        neededLeagues.add(f.league_code);
      }
      for (const lc of teamToLeagues.get(f.home_team.db_name.toLowerCase()) ?? []) {
        neededLeagues.add(lc);
      }
      for (const lc of teamToLeagues.get(f.away_team.db_name.toLowerCase()) ?? []) {
        neededLeagues.add(lc);
      }
    }

    // Fallback: if team directory didn't map cup teams, load all domestic leagues
    if (neededLeagues.size === 0 || (hasCup && teamToLeagues.size === 0)) {
      for (const lg of DOMESTIC_LEAGUES) neededLeagues.add(lg.league_code);
    }

    // 3. Fit each required domestic league ONCE in parallel
    const nowMs = Date.now();
    const bundles = new Map<string, LeagueFittedBundle>();
    await Promise.all(
      [...neededLeagues].map(async (lc) => {
        try {
          const b = await this.getOrFitLeagueBundle(lc, nowMs);
          if (b) bundles.set(lc, b);
        } catch {
          // skip failed league cleanly
        }
      }),
    );

    const findBestBundleForTeam = (team: string, preferredLeague: string | null) => {
      const key = team.toLowerCase();
      if (preferredLeague) {
        const pref = bundles.get(preferredLeague);
        if (pref && (pref.teamMatchCounts.get(key) ?? 0) >= 3) {
          return pref;
        }
      }
      let best: LeagueFittedBundle | null = null;
      let bestDate = '';
      const candidates = teamToLeagues.get(key) ?? [...bundles.keys()];
      for (const lc of candidates) {
        const b = bundles.get(lc);
        if (!b || (b.teamMatchCounts.get(key) ?? 0) < 3) continue;
        const latest = b.teamLatestDate.get(key) ?? '';
        if (!best || latest > bestDate) {
          best = b;
          bestDate = latest;
        }
      }
      return best;
    };

    // 4. Score every eligible fixture rapidly in memory using the cached league bundles
    const dayMap = new Map<string, DailyTopPickItem[]>();

    for (const f of eligibleFixtures) {
      const preferredLg = !f.is_european && !f.is_cup ? f.league_code : null;
      const homeBundle = findBestBundleForTeam(f.home_team.db_name, preferredLg);
      const awayBundle = findBestBundleForTeam(f.away_team.db_name, preferredLg);

      if (!homeBundle || !awayBundle) continue;

      const homeTeam = f.home_team.db_name;
      const awayTeam = f.away_team.db_name;
      const hKey = homeTeam.toLowerCase();
      const aKey = awayTeam.toLowerCase();

      const homeSamples = homeBundle.teamMatchCounts.get(hKey) ?? 0;
      const awaySamples = awayBundle.teamMatchCounts.get(aKey) ?? 0;
      if (homeSamples < 3 || awaySamples < 3) continue;

      const crossLeague = homeBundle.leagueCode !== awayBundle.leagueCode;
      const kickoffMs = Number.isFinite(Date.parse(f.kickoff_utc))
        ? Date.parse(f.kickoff_utc)
        : nowMs;

      // Expected goals from cached league Dixon-Coles models
      let rawLam: number;
      let rawMu: number;
      let baseGamma: number;
      let baseRho: number;

      if (!crossLeague) {
        const exp = homeBundle.ftModel.predictExpectedGoals(homeTeam, awayTeam);
        rawLam = exp.lambda;
        rawMu = exp.mu;
        baseGamma = homeBundle.ftModel.gamma;
        baseRho = homeBundle.ftModel.rho;
      } else {
        const hIdx = homeBundle.ftModel.teamToIdx.get(homeTeam);
        const aIdx = awayBundle.ftModel.teamToIdx.get(awayTeam);
        const hAlpha = hIdx !== undefined ? homeBundle.ftModel.alpha[hIdx] : 0;
        const hBeta = hIdx !== undefined ? homeBundle.ftModel.beta[hIdx] : 0;
        const hBonus = hIdx !== undefined ? homeBundle.ftModel.homeBonus[hIdx] : 0;
        const aAlpha = aIdx !== undefined ? awayBundle.ftModel.alpha[aIdx] : 0;
        const aBeta = aIdx !== undefined ? awayBundle.ftModel.beta[aIdx] : 0;
        const avgMu0 = 0.5 * (homeBundle.ftModel.mu0 + awayBundle.ftModel.mu0);
        baseGamma = 0.5 * (homeBundle.ftModel.gamma + awayBundle.ftModel.gamma);
        baseRho = 0.5 * (homeBundle.ftModel.rho + awayBundle.ftModel.rho);
        rawLam = Math.exp(clamp(avgMu0 + hAlpha - aBeta + baseGamma + hBonus, -3.5, 2.5));
        rawMu = Math.exp(clamp(avgMu0 + aAlpha - hBeta, -3.5, 2.5));
      }

      // League-level injuries (cached 15 min per league -> zero per-match API fan-out)
      const [homeInj, awayInj]: [TeamInjuryReport, TeamInjuryReport] = await Promise.all([
        this.injuriesService
          .getTeamInjuryFromLeague(homeBundle.leagueCode, homeTeam, homeBundle.knownTeams)
          .catch(() => buildTeamInjuryReport(homeTeam, [])),
        this.injuriesService
          .getTeamInjuryFromLeague(awayBundle.leagueCode, awayTeam, awayBundle.knownTeams)
          .catch(() => buildTeamInjuryReport(awayTeam, [])),
      ]);

      // Rest days
      const homeLatest = homeBundle.teamLatestDate.get(hKey);
      const awayLatest = awayBundle.teamLatestDate.get(aKey);
      const restAdj = computeRestFactor(
        homeLatest ? Math.round(daysBetween(kickoffMs, homeLatest)) : null,
        awayLatest ? Math.round(daysBetween(kickoffMs, awayLatest)) : null,
      );

      // Coaches H2H (instant in-memory tenure match)
      const [homeCoach, awayCoach] = await Promise.all([
        this.coachesService.resolveCoach({
          team: homeTeam,
          leagueCode: homeBundle.leagueCode,
          knownDbTeams: homeBundle.knownTeams,
          skipLiveLookup: true,
        }),
        this.coachesService.resolveCoach({
          team: awayTeam,
          leagueCode: awayBundle.leagueCode,
          knownDbTeams: awayBundle.knownTeams,
          skipLiveLookup: true,
        }),
      ]);

      const h2hMatches = homeBundle.matches.filter(
        (m) =>
          (m.home_team.toLowerCase() === hKey && m.away_team.toLowerCase() === aKey) ||
          (m.home_team.toLowerCase() === aKey && m.away_team.toLowerCase() === hKey),
      );
      const coachH2H = this.coachesService.evaluateCoachH2H({
        homeTeam,
        awayTeam,
        homeCoach,
        awayCoach,
        h2hMatches: homeBundle.matches,
      });

      // Rivalry profile
      const h2hCardVals = h2hMatches
        .filter(
          (m) =>
            m.home_yellows !== null &&
            m.away_yellows !== null &&
            m.home_reds !== null &&
            m.away_reds !== null,
        )
        .map((m) => m.home_yellows! + m.away_yellows! + m.home_reds! + m.away_reds!);
      const rivalry = evaluateRivalry({
        homeTeam,
        awayTeam,
        h2hMeetings: h2hMatches.length,
        h2hAvgCards: h2hCardVals.length
          ? h2hCardVals.reduce((a, b) => a + b, 0) / h2hCardVals.length
          : null,
        leagueAvgCards: homeBundle.leagueAvgCards,
      });

      // Cross-league / cross-tier strength prior (UEFA + domestic cups)
      let lgHomeMult = 1.0;
      let lgAwayMult = 1.0;
      if (crossLeague) {
        const diff =
          (LEAGUE_STRENGTH_PRIOR[homeBundle.leagueCode] ?? 0) -
          (LEAGUE_STRENGTH_PRIOR[awayBundle.leagueCode] ?? 0);
        lgHomeMult = clamp(Math.exp(diff), 0.6, 1.65);
        lgAwayMult = clamp(Math.exp(-diff), 0.6, 1.65);
      }

      let adjLam = clamp(
        rawLam *
          restAdj.homeMultiplier *
          homeInj.attack_multiplier *
          awayInj.defense_vulnerability_multiplier *
          coachH2H.home_goal_multiplier *
          lgHomeMult,
        0.15,
        5.5,
      );
      let adjMu = clamp(
        rawMu *
          restAdj.awayMultiplier *
          awayInj.attack_multiplier *
          homeInj.defense_vulnerability_multiplier *
          coachH2H.away_goal_multiplier *
          lgAwayMult,
        0.15,
        5.5,
      );

      const isDomesticCupFixture = f.category === 'domestic_cup';
      const totalParityComp = clamp(
        rivalry.adjustments.parity_compression +
          (isDomesticCupFixture ? DOMESTIC_CUP_PARITY_COMPRESSION : 0),
        0,
        0.22,
      );
      if (totalParityComp > 0) {
        const c = totalParityComp;
        const geo = Math.sqrt(adjLam * adjMu);
        adjLam = clamp((1 - c) * adjLam + c * geo, 0.15, 5.5);
        adjMu = clamp((1 - c) * adjMu + c * geo, 0.15, 5.5);
      }

      const effRho = clamp(baseRho + rivalry.adjustments.rho_shift, -0.2, 0.2);
      const ftMatrix = buildDixonColesMatrix(adjLam, adjMu, effRho, 10);

      // Coherent 1H matrix
      const h1Share = 0.5 * (homeBundle.leagueH1Share + awayBundle.leagueH1Share);
      const h1Matrix = buildDixonColesMatrix(adjLam * h1Share, adjMu * h1Share, 0, 6);

      // Corners & Cards from cached TwoSidedCountModels
      const cPairH = homeBundle.cornerModel.predictExpectedPair(homeTeam, awayTeam);
      const cPairA = crossLeague
        ? awayBundle.cornerModel.predictExpectedPair(homeTeam, awayTeam)
        : cPairH;
      const expHomeCorners = crossLeague
        ? 0.5 * (cPairH.homeExpected + cPairA.homeExpected)
        : cPairH.homeExpected;
      const expAwayCorners = crossLeague
        ? 0.5 * (cPairH.awayExpected + cPairA.awayExpected)
        : cPairH.awayExpected;

      const kPairH = homeBundle.cardModel.predictExpectedPair(homeTeam, awayTeam);
      const kPairA = crossLeague
        ? awayBundle.cardModel.predictExpectedPair(homeTeam, awayTeam)
        : kPairH;
      let expHomeCards = crossLeague
        ? 0.5 * (kPairH.homeExpected + kPairA.homeExpected)
        : kPairH.homeExpected;
      let expAwayCards = crossLeague
        ? 0.5 * (kPairH.awayExpected + kPairA.awayExpected)
        : kPairH.awayExpected;

      let pH = 0;
      let pA = 0;
      for (let x = 0; x < ftMatrix.length; x++) {
        for (let y = 0; y < ftMatrix.length; y++) {
          if (x > y) pH += ftMatrix[x][y];
          else if (x < y) pA += ftMatrix[x][y];
        }
      }
      const closenessMult = clamp(0.95 + 0.08 * (1 - Math.abs(pH - pA)), 0.95, 1.04);
      const hFoulMult = clamp(
        1 +
          0.2 *
            ((homeBundle.teamRecentFouls.get(hKey) ?? homeBundle.leagueAvgFouls) /
              homeBundle.leagueAvgFouls -
              1),
        0.92,
        1.08,
      );
      const aFoulMult = clamp(
        1 +
          0.2 *
            ((awayBundle.teamRecentFouls.get(aKey) ?? awayBundle.leagueAvgFouls) /
              awayBundle.leagueAvgFouls -
              1),
        0.92,
        1.08,
      );
      expHomeCards = clamp(
        expHomeCards * closenessMult * hFoulMult * rivalry.adjustments.cards_multiplier,
        0.3,
        6.5,
      );
      expAwayCards = clamp(
        expAwayCards * closenessMult * aFoulMult * rivalry.adjustments.cards_multiplier,
        0.3,
        6.5,
      );

      const ftExp = expectedGoalsFromMatrix(ftMatrix);
      const h1Exp = expectedGoalsFromMatrix(h1Matrix);

      const { markets } = calculateMarkets({
        homeTeam,
        awayTeam,
        ftScoreMatrix: ftMatrix,
        h1ScoreMatrix: h1Matrix,
        expectedTotalGoals: ftExp.home + ftExp.away,
        expectedH1Goals: h1Exp.home + h1Exp.away,
        expectedBookings: expHomeCards + expAwayCards,
        expectedCorners: expHomeCorners + expAwayCorners,
        bookingsOverLines: [2.5, 3.5, 4.5, 5.5].map((line) => ({
          line,
          overProb: homeBundle.cardModel.predictTotalOver(expHomeCards, expAwayCards, line),
        })),
        cornersOverLines: [6.5, 7.5, 8.5, 9.5, 10.5, 11.5].map((line) => ({
          line,
          overProb: homeBundle.cornerModel.predictTotalOver(expHomeCorners, expAwayCorners, line),
        })),
      });

      const best = this.selectBestMarketForDailyTop(markets, mode, marketFilter);
      const dayKey = f.kickoff_utc.slice(0, 10);
      const list = dayMap.get(dayKey) ?? [];

      list.push({
        rank: 0,
        espn_event_id: f.espn_event_id,
        league_code: f.league_code,
        league_name: f.league_name,
        country: f.country,
        category: f.category,
        is_european: f.is_european,
        is_cup: f.is_cup,
        kickoff_utc: f.kickoff_utc,
        venue: f.venue,
        home_team: {
          display_name: f.home_team.display_name,
          db_name: homeTeam,
          logo_url: f.home_team.logo_url,
          domestic_league: homeBundle.leagueCode,
        },
        away_team: {
          display_name: f.away_team.display_name,
          db_name: awayTeam,
          logo_url: f.away_team.logo_url,
          domestic_league: awayBundle.leagueCode,
        },
        market_key: best.market_key,
        market_name: best.market_name,
        best_pick: best.best_pick,
        probability: best.probability,
        probability_pct: best.probability_pct,
        fair_odds: best.fair_odds,
        expected_goals: `${roundTo(ftExp.home, 2)} - ${roundTo(ftExp.away, 2)}`,
        expected_corners: roundTo(expHomeCorners + expAwayCorners, 1),
        expected_bookings: roundTo(expHomeCards + expAwayCards, 1),
        rivalry_name: rivalry.name,
        is_sufficient_data: homeSamples >= 10 && awaySamples >= 10,
      });

      dayMap.set(dayKey, list);
    }

    const dayBuckets: DailyTopDayBucket[] = [...dayMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, items]) => {
        const sorted = [...items].sort((a, b) => {
          if (a.is_sufficient_data !== b.is_sufficient_data) {
            return a.is_sufficient_data ? -1 : 1;
          }
          return b.probability - a.probability;
        });
        const top = sorted.slice(0, limit).map((item, idx) => ({
          ...item,
          rank: idx + 1,
        }));
        return {
          date,
          total_matches_scanned: items.length,
          top_picks: top,
        };
      });

    const totalScanned = dayBuckets.reduce((acc, d) => acc + d.total_matches_scanned, 0);

    const payload = {
      window_days: days,
      limit_per_day: limit,
      mode,
      market_filter: marketFilter ?? null,
      cached: false,
      total_fixtures_scanned: totalScanned,
      leagues_fitted: bundles.size,
      compute_time_ms: Date.now() - t0,
      days: dayBuckets,
    };

    if (dayBuckets.length > 0) {
      this.dailyTopCache.set(cacheKey, {
        expiresAt: Date.now() + DAILY_TOP_CACHE_TTL_MS,
        value: payload,
      });
    }

    return payload;
  }
}
