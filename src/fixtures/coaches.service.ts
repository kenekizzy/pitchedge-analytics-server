import { Injectable } from '@nestjs/common';
import { clamp, roundTo } from '../predictions/models/math-utils';
import { DOMESTIC_LEAGUES } from './fixtures.service';
import { normalizeName, resolveEspnTeamToDb } from './team-name.resolver';

export interface CoachStint {
  team: string;
  from: string; // YYYY-MM-DD
  to: string | null; // null = current
}

export interface CoachInfo {
  name: string;
  team: string;
  since: string | null; // YYYY-MM-DD when known
  source: 'manual_override' | 'espn_live' | 'coach_registry' | 'unknown';
  stints: CoachStint[];
}

export interface CoachH2HMatchRow {
  match_date: string;
  home_team: string;
  away_team: string;
  fthg: number | null;
  ftag: number | null;
}

export interface CoachH2HReport {
  home_coach: CoachInfo;
  away_coach: CoachInfo;
  meetings: number;
  home_coach_wins: number;
  draws: number;
  away_coach_wins: number;
  avg_total_goals: number | null;
  tactical_edge_index: number; // Empirical-Bayes shrunk in (-1, 1)
  home_goal_multiplier: number;
  away_goal_multiplier: number;
  source: 'manual_override' | 'tenure_matched_db' | 'unavailable';
}

interface RegistryCoach {
  coach: string;
  since: string;
  priorStints?: CoachStint[];
}

/**
 * Curated manager registry with tenure start dates and notable prior Top-10-UEFA stints.
 * Used to filter historical `public.matches` H2H rows to actual coach-vs-coach meetings
 * (and automatically overridden/supplemented by ESPN live coach metadata or manual query params).
 */
const COACH_REGISTRY: Record<string, RegistryCoach> = {
  // England (E0)
  arsenal: { coach: 'Mikel Arteta', since: '2019-12-20' },
  'man city': { coach: 'Pep Guardiola', since: '2016-07-01' },
  liverpool: {
    coach: 'Arne Slot',
    since: '2024-06-01',
    priorStints: [{ team: 'Feyenoord', from: '2021-07-01', to: '2024-05-31' }],
  },
  chelsea: {
    coach: 'Enzo Maresca',
    since: '2024-07-01',
    priorStints: [{ team: 'Leicester', from: '2023-07-01', to: '2024-06-01' }],
  },
  'man united': {
    coach: 'Ruben Amorim',
    since: '2024-11-11',
    priorStints: [{ team: 'Sp Lisbon', from: '2020-03-04', to: '2024-11-10' }],
  },
  'aston villa': {
    coach: 'Unai Emery',
    since: '2022-11-01',
    priorStints: [{ team: 'Villarreal', from: '2020-07-23', to: '2022-10-24' }],
  },
  newcastle: { coach: 'Eddie Howe', since: '2021-11-08' },
  tottenham: { coach: 'Ange Postecoglou', since: '2023-07-01' },
  brighton: {
    coach: 'Fabian Hurzeler',
    since: '2024-07-01',
    priorStints: [{ team: 'St Pauli', from: '2022-12-23', to: '2024-06-15' }],
  },
  fulham: { coach: 'Marco Silva', since: '2021-07-01' },
  brentford: { coach: 'Thomas Frank', since: '2018-10-16' },
  bournemouth: {
    coach: 'Andoni Iraola',
    since: '2023-07-01',
    priorStints: [{ team: 'Vallecano', from: '2020-08-06', to: '2023-06-30' }],
  },
  'crystal palace': {
    coach: 'Oliver Glasner',
    since: '2024-02-19',
    priorStints: [{ team: 'Ein Frankfurt', from: '2021-07-01', to: '2023-06-30' }],
  },
  "nott'm forest": {
    coach: 'Nuno Espirito Santo',
    since: '2023-12-20',
    priorStints: [{ team: 'Tottenham', from: '2021-07-01', to: '2021-11-01' }],
  },
  everton: {
    coach: 'David Moyes',
    since: '2025-01-11',
    priorStints: [{ team: 'West Ham', from: '2019-12-29', to: '2024-05-31' }],
  },

  // Spain (SP1)
  'real madrid': { coach: 'Carlo Ancelotti', since: '2021-06-01' },
  barcelona: { coach: 'Hansi Flick', since: '2024-05-29' },
  'ath madrid': { coach: 'Diego Simeone', since: '2011-12-23' },
  'ath bilbao': { coach: 'Ernesto Valverde', since: '2022-06-30' },
  sociedad: { coach: 'Imanol Alguacil', since: '2018-12-26' },
  betis: { coach: 'Manuel Pellegrini', since: '2020-07-09' },
  villarreal: {
    coach: 'Marcelino',
    since: '2023-11-13',
    priorStints: [
      { team: 'Marseille', from: '2023-07-01', to: '2023-09-20' },
      { team: 'Ath Bilbao', from: '2021-01-03', to: '2022-05-24' },
    ],
  },
  girona: { coach: 'Michel', since: '2021-07-09' },

  // Italy (I1)
  inter: { coach: 'Simone Inzaghi', since: '2021-06-03' },
  napoli: {
    coach: 'Antonio Conte',
    since: '2024-06-05',
    priorStints: [{ team: 'Tottenham', from: '2021-11-02', to: '2023-03-26' }],
  },
  atalanta: { coach: 'Gian Piero Gasperini', since: '2016-06-14' },
  juventus: {
    coach: 'Thiago Motta',
    since: '2024-06-12',
    priorStints: [{ team: 'Bologna', from: '2022-09-12', to: '2024-05-31' }],
  },
  milan: {
    coach: 'Sergio Conceicao',
    since: '2024-12-30',
    priorStints: [{ team: 'Porto', from: '2017-06-08', to: '2024-06-03' }],
  },
  lazio: { coach: 'Marco Baroni', since: '2024-06-11' },
  fiorentina: {
    coach: 'Raffaele Palladino',
    since: '2024-06-04',
    priorStints: [{ team: 'Monza', from: '2022-09-13', to: '2024-06-03' }],
  },
  bologna: {
    coach: 'Vincenzo Italiano',
    since: '2024-06-05',
    priorStints: [{ team: 'Fiorentina', from: '2021-06-30', to: '2024-06-04' }],
  },

  // Germany (D1)
  'bayern munich': {
    coach: 'Vincent Kompany',
    since: '2024-05-29',
    priorStints: [
      { team: 'Burnley', from: '2022-06-14', to: '2024-05-28' },
      { team: 'Anderlecht', from: '2020-08-17', to: '2022-05-25' },
    ],
  },
  leverkusen: { coach: 'Xabi Alonso', since: '2022-10-05' },
  stuttgart: { coach: 'Sebastian Hoeness', since: '2023-04-03' },
  'rb leipzig': {
    coach: 'Marco Rose',
    since: '2022-09-08',
    priorStints: [{ team: 'Dortmund', from: '2021-07-01', to: '2022-05-20' }],
  },
  'ein frankfurt': { coach: 'Dino Toppmoller', since: '2023-07-01' },
  dortmund: { coach: 'Niko Kovac', since: '2025-02-02' },
  freiburg: { coach: 'Julian Schuster', since: '2024-07-01' },

  // France (F1)
  'paris sg': { coach: 'Luis Enrique', since: '2023-07-05' },
  marseille: {
    coach: 'Roberto De Zerbi',
    since: '2024-06-29',
    priorStints: [{ team: 'Brighton', from: '2022-09-18', to: '2024-05-19' }],
  },
  monaco: {
    coach: 'Adi Hutter',
    since: '2023-07-04',
    priorStints: [{ team: "M'gladbach", from: '2021-07-01', to: '2022-05-14' }],
  },
  lille: {
    coach: 'Bruno Genesio',
    since: '2024-06-05',
    priorStints: [{ team: 'Rennes', from: '2021-03-04', to: '2023-11-19' }],
  },
  nice: {
    coach: 'Franck Haise',
    since: '2024-06-06',
    priorStints: [{ team: 'Lens', from: '2020-02-25', to: '2024-06-05' }],
  },
  brest: { coach: 'Eric Roy', since: '2023-01-03' },

  // Portugal, Netherlands, Belgium, Turkey, Greece
  benfica: {
    coach: 'Bruno Lage',
    since: '2024-09-05',
    priorStints: [{ team: 'Wolves', from: '2021-06-09', to: '2022-10-02' }],
  },
  'psv eindhoven': {
    coach: 'Peter Bosz',
    since: '2023-07-01',
    priorStints: [{ team: 'Lyon', from: '2021-05-29', to: '2022-10-09' }],
  },
  ajax: {
    coach: 'Francesco Farioli',
    since: '2024-05-23',
    priorStints: [{ team: 'Nice', from: '2023-06-30', to: '2024-05-22' }],
  },
  'club brugge': { coach: 'Nicky Hayen', since: '2024-03-18' },
  galatasaray: { coach: 'Okan Buruk', since: '2022-06-23' },
  fenerbahce: {
    coach: 'Jose Mourinho',
    since: '2024-06-02',
    priorStints: [{ team: 'Roma', from: '2021-07-01', to: '2024-01-16' }],
  },
  olympiakos: {
    coach: 'Jose Luis Mendilibar',
    since: '2024-02-11',
    priorStints: [{ team: 'Sevilla', from: '2023-03-21', to: '2023-10-08' }],
  },
  paok: { coach: 'Razvan Lucescu', since: '2021-05-26' },
  aek: { coach: 'Matias Almeyda', since: '2022-05-20' },
};

const LEAGUE_TO_ESPN = new Map(DOMESTIC_LEAGUES.map((l) => [l.league_code, l.espn_code]));
const FETCH_TIMEOUT_MS = 3500;
const COACH_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

export function computeCoachMultipliers(
  homeCoachWins: number,
  draws: number,
  awayCoachWins: number,
): { tacticalEdge: number; homeMultiplier: number; awayMultiplier: number } {
  const meetings = homeCoachWins + draws + awayCoachWins;
  if (meetings <= 0) {
    return { tacticalEdge: 0, homeMultiplier: 1.0, awayMultiplier: 1.0 };
  }
  // Empirical-Bayes shrinkage (prior k = 6 meetings) to prevent small-sample overfitting
  const tacticalEdge = (homeCoachWins - awayCoachWins) / (meetings + 6);
  const homeMultiplier = clamp(Math.exp(0.1 * tacticalEdge), 0.93, 1.07);
  const awayMultiplier = clamp(Math.exp(-0.1 * tacticalEdge), 0.93, 1.07);
  return {
    tacticalEdge: roundTo(tacticalEdge, 4),
    homeMultiplier: roundTo(homeMultiplier, 4),
    awayMultiplier: roundTo(awayMultiplier, 4),
  };
}

@Injectable()
export class CoachesService {
  private readonly leagueTeamCoachesCache = new Map<string, CacheEntry<Map<string, string>>>();

  private async fetchEspnLeagueCoaches(
    leagueCode: string,
    knownDbTeams: string[],
  ): Promise<Map<string, string>> {
    const now = Date.now();
    const cached = this.leagueTeamCoachesCache.get(leagueCode);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const map = new Map<string, string>();
    const espnCode = LEAGUE_TO_ESPN.get(leagueCode);
    if (!espnCode) return map;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const resp = await fetch(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${espnCode}/teams`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; NestFootballCoaches/1.0)',
            Accept: 'application/json',
          },
          signal: controller.signal,
        },
      );
      if (!resp.ok) return map;
      const payload = (await resp.json()) as Record<string, any>;
      const teams = (payload.sports?.[0]?.leagues?.[0]?.teams ?? []) as Array<Record<string, any>>;

      for (const entry of teams) {
        const t = entry.team ?? entry;
        const displayName = String(t.displayName || t.name || '').trim();
        const coachName = String(
          t.coach?.displayName ||
            t.coach?.fullName ||
            t.coaches?.[0]?.displayName ||
            t.coaches?.[0]?.fullName ||
            '',
        ).trim();
        if (!displayName || !coachName) continue;

        const resolved = resolveEspnTeamToDb(displayName, knownDbTeams);
        map.set(normalizeName(resolved.dbName), coachName);
        map.set(normalizeName(displayName), coachName);
      }

      this.leagueTeamCoachesCache.set(leagueCode, {
        expiresAt: now + COACH_CACHE_TTL_MS,
        value: map,
      });
    } catch {
      // Non-fatal: fall back to curated registry
    } finally {
      clearTimeout(timer);
    }

    return map;
  }

  async resolveCoach(params: {
    team: string;
    leagueCode: string;
    knownDbTeams: string[];
    overrideName?: string;
    skipLiveLookup?: boolean;
  }): Promise<CoachInfo> {
    const { team, leagueCode, knownDbTeams, overrideName, skipLiveLookup } = params;
    const normTeam = normalizeName(team);
    const reg = COACH_REGISTRY[normTeam] ?? COACH_REGISTRY[team.toLowerCase()];

    if (overrideName && overrideName.trim() !== '') {
      const cleanOverride = overrideName.trim();
      const matchesReg = reg && normalizeName(reg.coach) === normalizeName(cleanOverride);
      return {
        name: cleanOverride,
        team,
        since: matchesReg ? reg.since : null,
        source: 'manual_override',
        stints: matchesReg
          ? [{ team, from: reg.since, to: null }, ...(reg.priorStints ?? [])]
          : [],
      };
    }

    // Try ESPN live coach lookup when allowed
    if (!skipLiveLookup) {
      const espnMap = await this.fetchEspnLeagueCoaches(leagueCode, knownDbTeams);
      const liveCoach = espnMap.get(normTeam);
      if (liveCoach) {
        const matchesReg = reg && normalizeName(reg.coach) === normalizeName(liveCoach);
        return {
          name: liveCoach,
          team,
          since: matchesReg ? reg.since : null,
          source: 'espn_live',
          stints: matchesReg
            ? [{ team, from: reg.since, to: null }, ...(reg.priorStints ?? [])]
            : [],
        };
      }
    }

    if (reg) {
      return {
        name: reg.coach,
        team,
        since: reg.since,
        source: 'coach_registry',
        stints: [{ team, from: reg.since, to: null }, ...(reg.priorStints ?? [])],
      };
    }

    return {
      name: `${team} Manager`,
      team,
      since: null,
      source: 'unknown',
      stints: [],
    };
  }

  /**
   * Computes coach-vs-coach H2H either from explicit manual counts or by filtering
   * historical H2H matches to the overlapping managerial tenures of both coaches.
   */
  evaluateCoachH2H(params: {
    homeTeam: string;
    awayTeam: string;
    homeCoach: CoachInfo;
    awayCoach: CoachInfo;
    h2hMatches: CoachH2HMatchRow[];
    manualOverride?: { homeWins: number; draws: number; awayWins: number };
  }): CoachH2HReport {
    const { homeTeam, awayTeam, homeCoach, awayCoach, h2hMatches, manualOverride } = params;

    if (manualOverride) {
      const { homeWins, draws, awayWins } = manualOverride;
      const meetings = homeWins + draws + awayWins;
      const mult = computeCoachMultipliers(homeWins, draws, awayWins);
      return {
        home_coach: homeCoach,
        away_coach: awayCoach,
        meetings,
        home_coach_wins: homeWins,
        draws,
        away_coach_wins: awayWins,
        avg_total_goals: null,
        tactical_edge_index: mult.tacticalEdge,
        home_goal_multiplier: mult.homeMultiplier,
        away_goal_multiplier: mult.awayMultiplier,
        source: 'manual_override',
      };
    }

    // Match across all overlapping (homeCoach stint, awayCoach stint) pairs in available DB matches
    let homeWins = 0;
    let draws = 0;
    let awayWins = 0;
    const goalTotals: number[] = [];

    const homeStints = homeCoach.stints;
    const awayStints = awayCoach.stints;

    if (homeStints.length > 0 && awayStints.length > 0) {
      const seenKeys = new Set<string>();
      for (const m of h2hMatches) {
        if (m.fthg === null || m.ftag === null) continue;
        const mKey = `${m.match_date}|${m.home_team}|${m.away_team}`;
        if (seenKeys.has(mKey)) continue;

        const mHomeLower = m.home_team.toLowerCase();
        const mAwayLower = m.away_team.toLowerCase();

        const homeStintMatch = (teamLower: string) =>
          homeStints.some(
            (s) =>
              s.team.toLowerCase() === teamLower &&
              m.match_date >= s.from &&
              (s.to === null || m.match_date <= s.to),
          );
        const awayStintMatch = (teamLower: string) =>
          awayStints.some(
            (s) =>
              s.team.toLowerCase() === teamLower &&
              m.match_date >= s.from &&
              (s.to === null || m.match_date <= s.to),
          );

        let homeCoachGoals: number | null = null;
        let awayCoachGoals: number | null = null;

        if (homeStintMatch(mHomeLower) && awayStintMatch(mAwayLower)) {
          homeCoachGoals = m.fthg;
          awayCoachGoals = m.ftag;
        } else if (homeStintMatch(mAwayLower) && awayStintMatch(mHomeLower)) {
          homeCoachGoals = m.ftag;
          awayCoachGoals = m.fthg;
        }

        if (homeCoachGoals !== null && awayCoachGoals !== null) {
          seenKeys.add(mKey);
          if (homeCoachGoals > awayCoachGoals) homeWins += 1;
          else if (homeCoachGoals === awayCoachGoals) draws += 1;
          else awayWins += 1;
          goalTotals.push(homeCoachGoals + awayCoachGoals);
        }
      }
    }

    const meetings = homeWins + draws + awayWins;
    const mult = computeCoachMultipliers(homeWins, draws, awayWins);
    const avgGoals =
      goalTotals.length > 0
        ? roundTo(goalTotals.reduce((a, b) => a + b, 0) / goalTotals.length, 2)
        : null;

    return {
      home_coach: homeCoach,
      away_coach: awayCoach,
      meetings,
      home_coach_wins: homeWins,
      draws,
      away_coach_wins: awayWins,
      avg_total_goals: avgGoals,
      tactical_edge_index: mult.tacticalEdge,
      home_goal_multiplier: mult.homeMultiplier,
      away_goal_multiplier: mult.awayMultiplier,
      source: meetings > 0 ? 'tenure_matched_db' : 'unavailable',
    };
  }
}
