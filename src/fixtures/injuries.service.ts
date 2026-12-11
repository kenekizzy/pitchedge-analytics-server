import { Injectable, Logger } from '@nestjs/common';
import { clamp, roundTo } from '../predictions/models/math-utils';
import { ALL_COMPETITIONS } from './fixtures.service';
import { normalizeName, resolveEspnTeamToDb } from './team-name.resolver';

export interface PlayerInjury {
  player: string;
  position: string | null;
  status: string;
  detail: string | null;
  severity: number;
}

export interface TeamInjuryReport {
  team: string;
  count: number;
  out_count: number;
  doubtful_count: number;
  attack_multiplier: number;
  defense_vulnerability_multiplier: number;
  players: PlayerInjury[];
}

export interface PreMatchMarketOdds {
  provider: string;
  home_win_pct: number | null;
  draw_pct: number | null;
  away_win_pct: number | null;
  over_2_5_pct: number | null;
  under_2_5_pct: number | null;
}

export interface MatchEnrichmentResult {
  source: 'espn_summary' | 'espn_league_injuries' | 'unavailable';
  home_injuries: TeamInjuryReport;
  away_injuries: TeamInjuryReport;
  market_odds: PreMatchMarketOdds | null;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const FETCH_TIMEOUT_MS = 4500;
const ESPN_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; NestFootballInjuries/1.0)',
  Accept: 'application/json',
};

const LEAGUE_TO_ESPN = new Map(ALL_COMPETITIONS.map((l) => [l.league_code, l.espn_code]));

function statusToSeverity(rawStatus: string): number {
  const s = rawStatus.toLowerCase();
  if (s.includes('out') || s.includes('suspend') || s.includes('injured reserve')) return 1.0;
  if (s.includes('doubt')) return 0.6;
  if (s.includes('question') || s.includes('day-to-day') || s.includes('day to day')) return 0.25;
  return 0.0;
}

function classifyPosition(pos: string | null): 'attack' | 'midfield' | 'defense' | 'gk' | 'unknown' {
  if (!pos) return 'unknown';
  const p = pos.trim().toUpperCase();
  if (p === 'G' || p === 'GK' || p.includes('GOAL')) return 'gk';
  if (
    p === 'F' ||
    p === 'FW' ||
    p === 'ST' ||
    p === 'CF' ||
    p === 'LW' ||
    p === 'RW' ||
    p === 'AM' ||
    p.includes('FORW') ||
    p.includes('STRIK') ||
    p.includes('WING')
  ) {
    return 'attack';
  }
  if (
    p === 'D' ||
    p === 'DF' ||
    p === 'CB' ||
    p === 'LB' ||
    p === 'RB' ||
    p === 'WB' ||
    p.includes('DEF') ||
    p.includes('BACK')
  ) {
    return 'defense';
  }
  if (p === 'M' || p === 'MF' || p === 'CM' || p === 'DM' || p.includes('MID')) {
    return 'midfield';
  }
  return 'unknown';
}

export function buildTeamInjuryReport(team: string, players: PlayerInjury[]): TeamInjuryReport {
  let attackLoad = 0;
  let defenseLoad = 0;
  let outCount = 0;
  let doubtfulCount = 0;

  for (const p of players) {
    if (p.severity <= 0) continue;
    if (p.severity >= 0.9) outCount += 1;
    else if (p.severity >= 0.5) doubtfulCount += 1;

    const role = classifyPosition(p.position);
    if (role === 'attack') {
      attackLoad += p.severity * 0.032;
    } else if (role === 'midfield') {
      attackLoad += p.severity * 0.018;
      defenseLoad += p.severity * 0.014;
    } else if (role === 'gk') {
      defenseLoad += p.severity * 0.035;
    } else if (role === 'defense') {
      defenseLoad += p.severity * 0.026;
    } else {
      attackLoad += p.severity * 0.015;
      defenseLoad += p.severity * 0.015;
    }
  }

  const attackMult = clamp(1.0 - Math.min(0.12, attackLoad), 0.88, 1.0);
  const defVulnMult = clamp(1.0 + Math.min(0.12, defenseLoad), 1.0, 1.12);

  return {
    team,
    count: players.length,
    out_count: outCount,
    doubtful_count: doubtfulCount,
    attack_multiplier: roundTo(attackMult, 4),
    defense_vulnerability_multiplier: roundTo(defVulnMult, 4),
    players,
  };
}

function americanToImpliedProb(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(String(raw).replace('+', ''));
  if (!Number.isFinite(n) || n === 0) return null;
  // Already decimal odds if in (1.01, 50) and not standard American (|n| >= 100)
  if (n > 1.01 && n < 50) {
    return 1 / n;
  }
  if (n >= 100) {
    return 100 / (n + 100);
  }
  if (n <= -100) {
    return Math.abs(n) / (Math.abs(n) + 100);
  }
  return null;
}

function parseEspnMarketOdds(payload: Record<string, any>): PreMatchMarketOdds | null {
  const oddsList = (payload.pickcenter ?? payload.odds ?? []) as Array<Record<string, any>>;
  if (!Array.isArray(oddsList) || oddsList.length === 0) return null;

  for (const entry of oddsList) {
    const provider = String(entry.provider?.name || 'ESPN Market');
    const hProbRaw = americanToImpliedProb(
      entry.homeTeamOdds?.moneyLine ?? entry.moneyline?.home?.close?.odds,
    );
    const aProbRaw = americanToImpliedProb(
      entry.awayTeamOdds?.moneyLine ?? entry.moneyline?.away?.close?.odds,
    );
    const dProbRaw = americanToImpliedProb(
      entry.drawOdds?.moneyLine ?? entry.moneyline?.draw?.close?.odds,
    );

    let homePct: number | null = null;
    let drawPct: number | null = null;
    let awayPct: number | null = null;

    if (hProbRaw && dProbRaw && aProbRaw) {
      const sum = hProbRaw + dProbRaw + aProbRaw;
      homePct = roundTo((hProbRaw / sum) * 100, 1);
      drawPct = roundTo((dProbRaw / sum) * 100, 1);
      awayPct = roundTo((aProbRaw / sum) * 100, 1);
    }

    let over25Pct: number | null = null;
    let under25Pct: number | null = null;
    const ouLine = Number(entry.overUnder);
    if (Math.abs(ouLine - 2.5) < 0.01) {
      const oRaw = americanToImpliedProb(entry.overOdds ?? entry.total?.over?.close?.odds);
      const uRaw = americanToImpliedProb(entry.underOdds ?? entry.total?.under?.close?.odds);
      if (oRaw && uRaw) {
        const sum = oRaw + uRaw;
        over25Pct = roundTo((oRaw / sum) * 100, 1);
        under25Pct = roundTo((uRaw / sum) * 100, 1);
      }
    }

    if (homePct !== null || over25Pct !== null) {
      return {
        provider,
        home_win_pct: homePct,
        draw_pct: drawPct,
        away_win_pct: awayPct,
        over_2_5_pct: over25Pct,
        under_2_5_pct: under25Pct,
      };
    }
  }

  return null;
}

function extractPlayersFromInjuryList(rawList: Array<Record<string, any>>): PlayerInjury[] {
  const players: PlayerInjury[] = [];
  for (const item of rawList) {
    const name = String(
      item.athlete?.displayName || item.athlete?.fullName || item.athlete?.shortName || '',
    ).trim();
    if (!name) continue;
    const status = String(item.status || item.type?.description || 'Questionable').trim();
    const severity = statusToSeverity(status);
    if (severity <= 0) continue;

    const position = item.athlete?.position?.abbreviation
      ? String(item.athlete.position.abbreviation)
      : item.athlete?.position?.displayName
        ? String(item.athlete.position.displayName)
        : null;
    const detail = item.shortComment
      ? String(item.shortComment)
      : item.details?.detail
        ? String(item.details.detail)
        : item.details?.type
          ? String(item.details.type)
          : null;

    players.push({
      player: name,
      position,
      status,
      detail,
      severity,
    });
  }
  return players;
}

@Injectable()
export class InjuriesService {
  private readonly logger = new Logger(InjuriesService.name);
  private readonly summaryCache = new Map<string, CacheEntry<Record<string, any>>>();
  private readonly leagueInjuriesCache = new Map<string, CacheEntry<Map<string, PlayerInjury[]>>>();

  private async fetchWithTimeout(url: string): Promise<Record<string, any> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        headers: ESPN_HEADERS,
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      return (await resp.json()) as Record<string, any>;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchLeagueInjuries(
    leagueCode: string,
    knownDbTeams: string[],
  ): Promise<Map<string, PlayerInjury[]>> {
    const now = Date.now();
    const cached = this.leagueInjuriesCache.get(leagueCode);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const map = new Map<string, PlayerInjury[]>();
    const espnCode = LEAGUE_TO_ESPN.get(leagueCode);
    if (!espnCode) return map;

    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${espnCode}/injuries`;
    const payload = await this.fetchWithTimeout(url);
    if (!payload) return map;

    const teamGroups = (payload.injuries ?? []) as Array<Record<string, any>>;
    for (const grp of teamGroups) {
      const displayName = String(grp.displayName || grp.team?.displayName || '').trim();
      if (!displayName) continue;
      const players = extractPlayersFromInjuryList((grp.injuries ?? []) as Array<Record<string, any>>);
      if (players.length === 0) continue;

      const resolved = resolveEspnTeamToDb(displayName, knownDbTeams);
      map.set(normalizeName(resolved.dbName), players);
      map.set(normalizeName(displayName), players);
    }

    this.leagueInjuriesCache.set(leagueCode, {
      expiresAt: now + CACHE_TTL_MS,
      value: map,
    });
    return map;
  }

  /** Fast league-level injury report lookup (uses 15-min RAM cache, ideal for batch Daily Top 10). */
  async getTeamInjuryFromLeague(
    leagueCode: string,
    team: string,
    knownDbTeams: string[],
  ): Promise<TeamInjuryReport> {
    const map = await this.fetchLeagueInjuries(leagueCode, knownDbTeams);
    const players = map.get(normalizeName(team)) ?? [];
    return buildTeamInjuryReport(team, players);
  }

  async getMatchEnrichment(params: {
    homeTeam: string;
    awayTeam: string;
    homeLeague: string;
    awayLeague: string;
    competitionCode?: string;
    knownDbTeams: string[];
    espnEventId?: string;
  }): Promise<MatchEnrichmentResult> {
    const {
      homeTeam,
      awayTeam,
      homeLeague,
      awayLeague,
      competitionCode,
      knownDbTeams,
      espnEventId,
    } = params;
    let homePlayers: PlayerInjury[] = [];
    let awayPlayers: PlayerInjury[] = [];
    let marketOdds: PreMatchMarketOdds | null = null;
    let source: MatchEnrichmentResult['source'] = 'unavailable';

    // 1. Try ESPN Match Summary if an espn_event_id was supplied (uses UCL/UEL/UECL slug when European)
    if (espnEventId) {
      const espnCode =
        (competitionCode ? LEAGUE_TO_ESPN.get(competitionCode.toUpperCase()) : undefined) ??
        LEAGUE_TO_ESPN.get(homeLeague);
      if (espnCode) {
        const cacheKey = `${espnCode}:${espnEventId}`;
        const cached = this.summaryCache.get(cacheKey);
        let summaryPayload: Record<string, any> | null =
          cached && cached.expiresAt > Date.now() ? cached.value : null;

        if (!summaryPayload) {
          const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${espnCode}/summary?event=${encodeURIComponent(espnEventId)}`;
          summaryPayload = await this.fetchWithTimeout(url);
          if (summaryPayload) {
            this.summaryCache.set(cacheKey, {
              expiresAt: Date.now() + CACHE_TTL_MS,
              value: summaryPayload,
            });
          }
        }

        if (summaryPayload) {
          source = 'espn_summary';
          marketOdds = parseEspnMarketOdds(summaryPayload);

          const injGroups = (summaryPayload.injuries ?? []) as Array<Record<string, any>>;
          for (const grp of injGroups) {
            const rawTeam = String(grp.team?.displayName || grp.displayName || '').trim();
            if (!rawTeam) continue;
            const resolved = resolveEspnTeamToDb(rawTeam, [homeTeam, awayTeam, ...knownDbTeams]);
            const players = extractPlayersFromInjuryList(
              (grp.injuries ?? []) as Array<Record<string, any>>,
            );

            if (normalizeName(resolved.dbName) === normalizeName(homeTeam)) {
              homePlayers = players;
            } else if (normalizeName(resolved.dbName) === normalizeName(awayTeam)) {
              awayPlayers = players;
            }
          }
        }
      }
    }

    // 2. Fallback to ESPN league-wide injuries endpoint when summary lacked injury data
    if (homePlayers.length === 0 && awayPlayers.length === 0) {
      try {
        const [homeMap, awayMap] = await Promise.all([
          this.fetchLeagueInjuries(homeLeague, knownDbTeams),
          awayLeague === homeLeague
            ? Promise.resolve(null)
            : this.fetchLeagueInjuries(awayLeague, knownDbTeams),
        ]);
        const effectiveAwayMap = awayMap ?? homeMap;

        const hFound = homeMap.get(normalizeName(homeTeam));
        const aFound = effectiveAwayMap.get(normalizeName(awayTeam));
        if (hFound) homePlayers = hFound;
        if (aFound) awayPlayers = aFound;
        if (homeMap.size > 0 || effectiveAwayMap.size > 0) {
          source = source === 'espn_summary' ? 'espn_summary' : 'espn_league_injuries';
        }
      } catch (err) {
        this.logger.debug(
          `League injuries lookup skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return {
      source,
      home_injuries: buildTeamInjuryReport(homeTeam, homePlayers),
      away_injuries: buildTeamInjuryReport(awayTeam, awayPlayers),
      market_odds: marketOdds,
    };
  }
}
