import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { SyncService } from '../sync/sync.service';

export const ALLOWED_SORT_COLUMNS = new Set([
  'match_date',
  'total_goals',
  'total_corners',
  'total_cards',
  'total_shots',
  'total_sot',
  'winning_margin',
]);

function splitCsv(val?: string): string[] {
  if (!val) return [];
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseBool(val?: string): boolean | undefined {
  if (val === undefined || val === '') return undefined;
  const low = val.toLowerCase();
  if (low === 'true' || low === '1') return true;
  if (low === 'false' || low === '0') return false;
  throw new BadRequestException(`Invalid boolean value: '${val}'`);
}

function parseOptionalInt(val?: string, name?: string): number | undefined {
  if (val === undefined || val === '') return undefined;
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0) {
    throw new BadRequestException(`Invalid integer for '${name}': '${val}'`);
  }
  return n;
}

@Injectable()
export class MatchesService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly syncService: SyncService,
  ) {}

  async getHealth() {
    if (!this.supabase.isConfigured()) {
      return {
        status: 'degraded',
        supabase_configured: false,
        message: 'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env',
        weekly_schedule: this.syncService.getScheduleInfo(),
      };
    }

    const client = this.supabase.getClient();
    const [leaguesRes, matchesRes, oddsRes, runsRes, latestRes] = await Promise.all([
      client.from('leagues').select('*', { count: 'exact', head: true }),
      client.from('matches').select('*', { count: 'exact', head: true }),
      client.from('match_odds').select('*', { count: 'exact', head: true }),
      client.from('sync_runs').select('*', { count: 'exact', head: true }),
      client
        .from('matches')
        .select('match_date')
        .order('match_date', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    return {
      status: 'ok',
      supabase_configured: true,
      latest_match_date: latestRes.data?.match_date ?? null,
      counts: {
        leagues: leaguesRes.count ?? 0,
        matches: matchesRes.count ?? 0,
        match_odds: oddsRes.count ?? 0,
        sync_runs: runsRes.count ?? 0,
      },
      weekly_schedule: this.syncService.getScheduleInfo(),
    };
  }

  async listLeagues() {
    const client = this.supabase.getClient();
    const { data, error } = await client.rpc('get_leagues_summary');
    if (error) throw new Error(error.message);
    return { leagues: data ?? [] };
  }

  async listTeams(params: { league?: string; season?: string; q?: string }) {
    const client = this.supabase.getClient();
    const leagues = splitCsv(params.league);
    const seasons = splitCsv(params.season);

    const { data, error } = await client.rpc('get_teams_directory', {
      p_leagues: leagues.length ? leagues : null,
      p_seasons: seasons.length ? seasons : null,
      p_search: params.q?.trim() || null,
    });
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<{ team: string; league_code: string }>;
    return { count: rows.length, teams: rows };
  }

  async searchMatches(params: {
    league?: string;
    season?: string;
    team?: string;
    home_team?: string;
    away_team?: string;
    date_from?: string;
    date_to?: string;
    ftr?: string;
    btts?: string;
    over_2_5?: string;
    min_goals?: string;
    max_goals?: string;
    min_corners?: string;
    min_cards?: string;
    has_red_card?: string;
    sort_by?: string;
    sort_dir?: string;
    limit?: string;
    offset?: string;
  }) {
    const sortBy = params.sort_by || 'match_date';
    if (!ALLOWED_SORT_COLUMNS.has(sortBy)) {
      throw new BadRequestException(
        `Invalid sort_by '${sortBy}'. Allowed: ${[...ALLOWED_SORT_COLUMNS].sort().join(', ')}`,
      );
    }

    const ascending = (params.sort_dir || 'desc').toLowerCase() === 'asc';
    const limit = Math.min(Math.max(parseOptionalInt(params.limit, 'limit') ?? 50, 1), 500);
    const offset = parseOptionalInt(params.offset, 'offset') ?? 0;

    const client = this.supabase.getClient();
    let query = client.from('v_matches_flat').select('*', { count: 'exact' });

    const leagues = splitCsv(params.league);
    if (leagues.length) query = query.in('league_code', leagues);

    const seasons = splitCsv(params.season);
    if (seasons.length) query = query.in('season', seasons);

    if (params.team) {
      const safe = params.team.replace(/[,%()]/g, '');
      query = query.or(`home_team.ilike.%${safe}%,away_team.ilike.%${safe}%`);
    }
    if (params.home_team) query = query.ilike('home_team', `%${params.home_team}%`);
    if (params.away_team) query = query.ilike('away_team', `%${params.away_team}%`);
    if (params.date_from) query = query.gte('match_date', params.date_from);
    if (params.date_to) query = query.lte('match_date', params.date_to);
    if (params.ftr) query = query.eq('ftr', params.ftr.toUpperCase());

    const btts = parseBool(params.btts);
    if (btts !== undefined) query = query.eq('btts', btts);

    const over25 = parseBool(params.over_2_5);
    if (over25 !== undefined) query = query.eq('over_2_5', over25);

    const hasRed = parseBool(params.has_red_card);
    if (hasRed !== undefined) query = query.eq('has_red_card', hasRed);

    const minGoals = parseOptionalInt(params.min_goals, 'min_goals');
    if (minGoals !== undefined) query = query.gte('total_goals', minGoals);

    const maxGoals = parseOptionalInt(params.max_goals, 'max_goals');
    if (maxGoals !== undefined) query = query.lte('total_goals', maxGoals);

    const minCorners = parseOptionalInt(params.min_corners, 'min_corners');
    if (minCorners !== undefined) query = query.gte('total_corners', minCorners);

    const minCards = parseOptionalInt(params.min_cards, 'min_cards');
    if (minCards !== undefined) query = query.gte('total_cards', minCards);

    query = query
      .order(sortBy, { ascending, nullsFirst: false })
      .order('match_id', { ascending })
      .range(offset, offset + limit - 1);

    const { data, count, error } = await query;
    if (error) throw new Error(error.message);

    return {
      total: count ?? 0,
      limit,
      offset,
      count: data?.length ?? 0,
      items: data ?? [],
    };
  }

  async getMatchDetail(matchId: number) {
    const client = this.supabase.getClient();
    const { data: matchRow, error: mErr } = await client
      .from('matches')
      .select('*, leagues(league_name, country)')
      .eq('match_id', matchId)
      .maybeSingle();

    if (mErr) throw new Error(mErr.message);
    if (!matchRow) throw new NotFoundException(`Match ${matchId} not found`);

    const [marketsRes, oddsRes] = await Promise.all([
      client.from('match_markets').select('*').eq('match_id', matchId).maybeSingle(),
      client
        .from('match_odds')
        .select('source,bookmaker,market,period,timing,line,outcome,odds')
        .eq('match_id', matchId)
        .order('market')
        .order('timing')
        .order('line')
        .order('bookmaker')
        .order('outcome'),
    ]);

    if (marketsRes.error) throw new Error(marketsRes.error.message);
    if (oddsRes.error) throw new Error(oddsRes.error.message);

    return {
      match: matchRow,
      markets: marketsRes.data ?? null,
      odds_count: oddsRes.data?.length ?? 0,
      odds: oddsRes.data ?? [],
    };
  }

  async getMatchOdds(
    matchId: number,
    filters: {
      market?: string;
      timing?: string;
      bookmaker?: string;
      source?: string;
      period?: string;
    },
  ) {
    const client = this.supabase.getClient();
    const { data: exists } = await client
      .from('matches')
      .select('match_id')
      .eq('match_id', matchId)
      .maybeSingle();

    if (!exists) throw new NotFoundException(`Match ${matchId} not found`);

    let query = client
      .from('match_odds')
      .select('source,bookmaker,market,period,timing,line,outcome,odds')
      .eq('match_id', matchId);

    if (filters.market) query = query.eq('market', filters.market);
    if (filters.timing) query = query.eq('timing', filters.timing);
    if (filters.bookmaker) query = query.eq('bookmaker', filters.bookmaker);
    if (filters.source) query = query.eq('source', filters.source);
    if (filters.period) query = query.eq('period', filters.period);

    query = query
      .order('market')
      .order('timing')
      .order('line')
      .order('bookmaker')
      .order('outcome');

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    return {
      match_id: matchId,
      count: data?.length ?? 0,
      odds: data ?? [],
    };
  }

  async getTeamStats(
    teamName: string,
    params: { league?: string; season?: string; venue?: string; last_n?: string },
  ) {
    const venue = (params.venue || 'all').toLowerCase();
    if (!['all', 'home', 'away'].includes(venue)) {
      throw new BadRequestException("venue must be 'all', 'home', or 'away'");
    }
    const lastN = parseOptionalInt(params.last_n, 'last_n');

    const client = this.supabase.getClient();
    let query = client.from('v_matches_flat').select('*');

    const safeTeam = teamName.replace(/[,%()]/g, '');
    if (venue === 'home') {
      query = query.ilike('home_team', safeTeam);
    } else if (venue === 'away') {
      query = query.ilike('away_team', safeTeam);
    } else {
      query = query.or(`home_team.ilike.${safeTeam},away_team.ilike.${safeTeam}`);
    }

    const leagues = splitCsv(params.league);
    if (leagues.length) query = query.in('league_code', leagues);

    const seasons = splitCsv(params.season);
    if (seasons.length) query = query.in('season', seasons);

    query = query
      .order('match_date', { ascending: false })
      .order('match_id', { ascending: false })
      .limit(lastN ? Math.min(lastN, 200) : 500);

    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    if (!rows || rows.length === 0) {
      throw new NotFoundException(
        `No matches found for team '${teamName}'. Use GET /teams?q=${teamName} to check exact names.`,
      );
    }

    const n = rows.length;
    let wins = 0;
    let draws = 0;
    let losses = 0;
    let cleanSheets = 0;
    let winToNil = 0;

    const gfList: number[] = [];
    const gaList: number[] = [];
    const cfList: number[] = [];
    const caList: number[] = [];
    const cTotList: number[] = [];
    const yfList: number[] = [];
    const yTotList: number[] = [];
    const cardsTotList: number[] = [];
    const sfList: number[] = [];
    const sotfList: number[] = [];
    const recent: Array<Record<string, unknown>> = [];

    const avg = (vals: number[]) =>
      vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)) : null;

    const pctBool = (col: string) => {
      const valid = rows.map((r) => r[col]).filter((v) => v !== null && v !== undefined);
      if (!valid.length) return null;
      const hits = valid.filter((v) => v === true || v === 1).length;
      return Number(((hits / valid.length) * 100).toFixed(1));
    };

    for (const r of rows) {
      const isHome = String(r.home_team).toLowerCase() === teamName.toLowerCase();
      const gf = isHome ? r.fthg : r.ftag;
      const ga = isHome ? r.ftag : r.fthg;

      if (gf !== null && ga !== null) {
        gfList.push(gf);
        gaList.push(ga);
        if (gf > ga) {
          wins += 1;
          if (ga === 0) winToNil += 1;
        } else if (gf === ga) {
          draws += 1;
        } else {
          losses += 1;
        }
        if (ga === 0) cleanSheets += 1;
      }

      const cf = isHome ? r.home_corners : r.away_corners;
      const ca = isHome ? r.away_corners : r.home_corners;
      if (cf !== null && ca !== null) {
        cfList.push(cf);
        caList.push(ca);
        cTotList.push(cf + ca);
      }

      const yf = isHome ? r.home_yellows : r.away_yellows;
      if (yf !== null) yfList.push(yf);
      if (r.total_yellows !== null) yTotList.push(r.total_yellows);
      if (r.total_cards !== null) cardsTotList.push(r.total_cards);

      const sf = isHome ? r.home_shots : r.away_shots;
      const sotf = isHome ? r.home_sot : r.away_sot;
      if (sf !== null) sfList.push(sf);
      if (sotf !== null) sotfList.push(sotf);

      if (recent.length < 5) {
        recent.push({
          match_id: r.match_id,
          match_date: r.match_date,
          season: r.season,
          venue: isHome ? 'H' : 'A',
          opponent: isHome ? r.away_team : r.home_team,
          score: gf !== null && ga !== null ? `${gf}-${ga}` : null,
          corners: cf !== null && ca !== null ? `${cf}-${ca}` : null,
          total_cards: r.total_cards,
        });
      }
    }

    const canonical =
      String(rows[0].home_team).toLowerCase() === teamName.toLowerCase()
        ? rows[0].home_team
        : rows[0].away_team;

    return {
      team: canonical,
      filters: {
        league: params.league ?? null,
        season: params.season ?? null,
        venue,
        last_n: lastN ?? null,
      },
      played: n,
      record: {
        wins,
        draws,
        losses,
        win_pct: Number(((wins / n) * 100).toFixed(1)),
      },
      goals: {
        scored_avg: avg(gfList),
        conceded_avg: avg(gaList),
        total_goals_avg: avg(rows.map((r) => r.total_goals).filter((v) => v !== null)),
        over_1_5_pct: pctBool('over_1_5'),
        over_2_5_pct: pctBool('over_2_5'),
        over_3_5_pct: pctBool('over_3_5'),
        btts_pct: pctBool('btts'),
        h1_over_0_5_pct: pctBool('h1_over_0_5'),
        clean_sheet_pct: Number(((cleanSheets / n) * 100).toFixed(1)),
        win_to_nil_pct: Number(((winToNil / n) * 100).toFixed(1)),
      },
      props_averages: {
        corners_for_avg: avg(cfList),
        corners_against_avg: avg(caList),
        total_corners_avg: avg(cTotList),
        yellows_for_avg: avg(yfList),
        total_yellows_avg: avg(yTotList),
        total_cards_avg: avg(cardsTotList),
        red_card_match_pct: pctBool('has_red_card'),
        shots_for_avg: avg(sfList),
        sot_for_avg: avg(sotfList),
      },
      recent_matches: recent,
    };
  }

  async getHeadToHead(teamA: string, teamB: string, limitRaw?: string) {
    if (!teamA || !teamB) {
      throw new BadRequestException('Both team_a and team_b query parameters are required.');
    }
    const limit = Math.min(Math.max(parseOptionalInt(limitRaw, 'limit') ?? 20, 1), 100);
    const safeA = teamA.replace(/[,%()]/g, '');
    const safeB = teamB.replace(/[,%()]/g, '');

    const client = this.supabase.getClient();
    const { data: rows, error } = await client
      .from('v_matches_flat')
      .select('*')
      .or(
        `and(home_team.ilike.${safeA},away_team.ilike.${safeB}),and(home_team.ilike.${safeB},away_team.ilike.${safeA})`,
      )
      .order('match_date', { ascending: false })
      .order('match_id', { ascending: false })
      .limit(limit);

    if (error) throw new Error(error.message);
    if (!rows || rows.length === 0) {
      throw new NotFoundException(`No head-to-head matches found for '${teamA}' vs '${teamB}'`);
    }

    let aWins = 0;
    let bWins = 0;
    let draws = 0;

    for (const r of rows) {
      if (r.ftr === 'D') {
        draws += 1;
      } else if (
        (r.ftr === 'H' && String(r.home_team).toLowerCase() === teamA.toLowerCase()) ||
        (r.ftr === 'A' && String(r.away_team).toLowerCase() === teamA.toLowerCase())
      ) {
        aWins += 1;
      } else if (r.ftr === 'H' || r.ftr === 'A') {
        bWins += 1;
      }
    }

    const avgCol = (col: string) => {
      const vals = rows.map((r) => r[col]).filter((v) => v !== null && v !== undefined);
      return vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)) : null;
    };
    const pctCol = (col: string) => {
      const vals = rows.map((r) => r[col]).filter((v) => v !== null && v !== undefined);
      if (!vals.length) return null;
      return Number(((vals.filter((v) => v === true || v === 1).length / vals.length) * 100).toFixed(1));
    };

    return {
      team_a: teamA,
      team_b: teamB,
      meetings: rows.length,
      summary: {
        team_a_wins: aWins,
        draws,
        team_b_wins: bWins,
        avg_total_goals: avgCol('total_goals'),
        over_2_5_pct: pctCol('over_2_5'),
        btts_pct: pctCol('btts'),
        avg_total_corners: avgCol('total_corners'),
        avg_total_cards: avgCol('total_cards'),
      },
      matches: rows,
    };
  }

  async getMarketsSummary(params: { group_by?: string; league?: string; season?: string }) {
    const groupBy = params.group_by || 'league';
    if (!['league', 'season'].includes(groupBy)) {
      throw new BadRequestException("group_by must be 'league' or 'season'");
    }
    const leagues = splitCsv(params.league);
    const seasons = splitCsv(params.season);

    const client = this.supabase.getClient();
    const { data, error } = await client.rpc('get_markets_summary', {
      p_group_by: groupBy,
      p_leagues: leagues.length ? leagues : null,
      p_seasons: seasons.length ? seasons : null,
    });
    if (error) throw new Error(error.message);

    return {
      group_by: groupBy,
      rows: data ?? [],
    };
  }
}
