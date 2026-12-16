import { parse } from 'csv-parse/sync';

export const TOP_10_LEAGUE_CODES = [
  'E0',
  'I1',
  'SP1',
  'D1',
  'F1',
  'P1',
  'B1',
  'N1',
  'T1',
  'G1',
] as const;

export const SUB_LEAGUE_CODES = [
  'E1',
  'E2',
  'E3',
  'I2',
  'SP2',
  'D2',
  'F2',
] as const;

export const DEFAULT_LEAGUES = [
  ...TOP_10_LEAGUE_CODES,
  ...SUB_LEAGUE_CODES,
] as const;

export const LEAGUE_CATALOG_METADATA: Record<
  string,
  { league_name: string; country: string; espn_code: string; oddsportal_slug: string }
> = {
  E0: { league_name: 'ENG-Premier League', country: 'England', espn_code: 'eng.1', oddsportal_slug: 'england-premier-league' },
  E1: { league_name: 'ENG-EFL Championship', country: 'England', espn_code: 'eng.2', oddsportal_slug: 'england-championship' },
  E2: { league_name: 'ENG-League One', country: 'England', espn_code: 'eng.3', oddsportal_slug: 'england-league-one' },
  E3: { league_name: 'ENG-League Two', country: 'England', espn_code: 'eng.4', oddsportal_slug: 'england-league-two' },
  I1: { league_name: 'ITA-Serie A', country: 'Italy', espn_code: 'ita.1', oddsportal_slug: 'italy-serie-a' },
  I2: { league_name: 'ITA-Serie B', country: 'Italy', espn_code: 'ita.2', oddsportal_slug: 'italy-serie-b' },
  SP1: { league_name: 'ESP-La Liga', country: 'Spain', espn_code: 'esp.1', oddsportal_slug: 'spain-laliga' },
  SP2: { league_name: 'ESP-La Liga 2', country: 'Spain', espn_code: 'esp.2', oddsportal_slug: 'spain-laliga2' },
  D1: { league_name: 'GER-Bundesliga', country: 'Germany', espn_code: 'ger.1', oddsportal_slug: 'germany-bundesliga' },
  D2: { league_name: 'GER-2. Bundesliga', country: 'Germany', espn_code: 'ger.2', oddsportal_slug: 'germany-2-bundesliga' },
  F1: { league_name: 'FRA-Ligue 1', country: 'France', espn_code: 'fra.1', oddsportal_slug: 'france-ligue-1' },
  F2: { league_name: 'FRA-Ligue 2', country: 'France', espn_code: 'fra.2', oddsportal_slug: 'france-ligue-2' },
  P1: { league_name: 'POR-Primeira Liga', country: 'Portugal', espn_code: 'por.1', oddsportal_slug: 'liga-portugal' },
  B1: { league_name: 'BEL-First Division A', country: 'Belgium', espn_code: 'bel.1', oddsportal_slug: 'jupiler-pro-league' },
  N1: { league_name: 'NED-Eredivisie', country: 'Netherlands', espn_code: 'ned.1', oddsportal_slug: 'eredivisie' },
  T1: { league_name: 'TUR-Super Lig', country: 'Turkey', espn_code: 'tur.1', oddsportal_slug: 'turkey-super-lig' },
  G1: { league_name: 'GRE-Super League', country: 'Greece', espn_code: 'gre.1', oddsportal_slug: 'greece-super-league' },
};

export const DEFAULT_SEASONS = [
  '2122',
  '2223',
  '2324',
  '2425',
  '2526',
  '2627',
] as const;

export interface MatchUpsertRow {
  league_code: string;
  season: string;
  match_date: string;
  kickoff_time: string | null;
  home_team: string;
  away_team: string;
  referee: string | null;
  fthg: number | null;
  ftag: number | null;
  ftr: string | null;
  hthg: number | null;
  htag: number | null;
  htr: string | null;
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
  updated_at: string;
}

export interface MatchMarketRow {
  match_id?: number;
  total_goals: number | null;
  dc_1x: boolean | null;
  dc_x2: boolean | null;
  dc_12: boolean | null;
  over_0_5: boolean | null;
  over_1_5: boolean | null;
  over_2_5: boolean | null;
  over_3_5: boolean | null;
  over_4_5: boolean | null;
  btts: boolean | null;
  h1_goals: number | null;
  h2_goals: number | null;
  h2_result: string | null;
  ht_ft: string | null;
  h1_over_0_5: boolean | null;
  h1_over_1_5: boolean | null;
  h2_over_0_5: boolean | null;
  h2_over_1_5: boolean | null;
  home_win_o2_5: boolean | null;
  away_win_o2_5: boolean | null;
  home_win_btts: boolean | null;
  away_win_btts: boolean | null;
  home_over_0_5: boolean | null;
  home_over_1_5: boolean | null;
  away_over_0_5: boolean | null;
  away_over_1_5: boolean | null;
  home_clean_sheet: boolean | null;
  away_clean_sheet: boolean | null;
  home_win_to_nil: boolean | null;
  away_win_to_nil: boolean | null;
  goals_odd: boolean | null;
  winning_margin: number | null;
  total_corners: number | null;
  corner_diff_home: number | null;
  total_yellows: number | null;
  total_reds: number | null;
  total_cards: number | null;
  booking_points: number | null;
  has_red_card: boolean | null;
  total_shots: number | null;
  total_sot: number | null;
}

export interface MatchOddsRow {
  match_id?: number;
  source: string;
  bookmaker: string;
  market: string;
  period: string;
  timing: string;
  line: string;
  outcome: string;
  odds: number;
}

export interface ParsedMatchBundle {
  naturalKey: string;
  match: MatchUpsertRow;
  markets: MatchMarketRow;
  odds: MatchOddsRow[];
}

type StaticOddsSpec = [
  bookmaker: string,
  market: string,
  timing: 'opening' | 'closing',
  line: string,
  outcome: string,
];

const FD_STATIC_ODDS_MAP: Record<string, StaticOddsSpec> = {
  // 1X2 Opening
  B365H: ['B365', '1x2', 'opening', '', 'H'],
  B365D: ['B365', '1x2', 'opening', '', 'D'],
  B365A: ['B365', '1x2', 'opening', '', 'A'],
  PSH: ['Pinnacle', '1x2', 'opening', '', 'H'],
  PSD: ['Pinnacle', '1x2', 'opening', '', 'D'],
  PSA: ['Pinnacle', '1x2', 'opening', '', 'A'],
  BFEH: ['BetfairExchange', '1x2', 'opening', '', 'H'],
  BFED: ['BetfairExchange', '1x2', 'opening', '', 'D'],
  BFEA: ['BetfairExchange', '1x2', 'opening', '', 'A'],
  MaxH: ['MarketMax', '1x2', 'opening', '', 'H'],
  MaxD: ['MarketMax', '1x2', 'opening', '', 'D'],
  MaxA: ['MarketMax', '1x2', 'opening', '', 'A'],
  AvgH: ['MarketAvg', '1x2', 'opening', '', 'H'],
  AvgD: ['MarketAvg', '1x2', 'opening', '', 'D'],
  AvgA: ['MarketAvg', '1x2', 'opening', '', 'A'],
  // 1X2 Closing
  B365CH: ['B365', '1x2', 'closing', '', 'H'],
  B365CD: ['B365', '1x2', 'closing', '', 'D'],
  B365CA: ['B365', '1x2', 'closing', '', 'A'],
  PSCH: ['Pinnacle', '1x2', 'closing', '', 'H'],
  PSCD: ['Pinnacle', '1x2', 'closing', '', 'D'],
  PSCA: ['Pinnacle', '1x2', 'closing', '', 'A'],
  BFECH: ['BetfairExchange', '1x2', 'closing', '', 'H'],
  BFECD: ['BetfairExchange', '1x2', 'closing', '', 'D'],
  BFECA: ['BetfairExchange', '1x2', 'closing', '', 'A'],
  MaxCH: ['MarketMax', '1x2', 'closing', '', 'H'],
  MaxCD: ['MarketMax', '1x2', 'closing', '', 'D'],
  MaxCA: ['MarketMax', '1x2', 'closing', '', 'A'],
  AvgCH: ['MarketAvg', '1x2', 'closing', '', 'H'],
  AvgCD: ['MarketAvg', '1x2', 'closing', '', 'D'],
  AvgCA: ['MarketAvg', '1x2', 'closing', '', 'A'],
  // O/U 2.5 Opening
  'B365>2.5': ['B365', 'over_under', 'opening', '2.5', 'over'],
  'B365<2.5': ['B365', 'over_under', 'opening', '2.5', 'under'],
  'P>2.5': ['Pinnacle', 'over_under', 'opening', '2.5', 'over'],
  'P<2.5': ['Pinnacle', 'over_under', 'opening', '2.5', 'under'],
  'BFE>2.5': ['BetfairExchange', 'over_under', 'opening', '2.5', 'over'],
  'BFE<2.5': ['BetfairExchange', 'over_under', 'opening', '2.5', 'under'],
  'Max>2.5': ['MarketMax', 'over_under', 'opening', '2.5', 'over'],
  'Max<2.5': ['MarketMax', 'over_under', 'opening', '2.5', 'under'],
  'Avg>2.5': ['MarketAvg', 'over_under', 'opening', '2.5', 'over'],
  'Avg<2.5': ['MarketAvg', 'over_under', 'opening', '2.5', 'under'],
  // O/U 2.5 Closing
  'B365C>2.5': ['B365', 'over_under', 'closing', '2.5', 'over'],
  'B365C<2.5': ['B365', 'over_under', 'closing', '2.5', 'under'],
  'PC>2.5': ['Pinnacle', 'over_under', 'closing', '2.5', 'over'],
  'PC<2.5': ['Pinnacle', 'over_under', 'closing', '2.5', 'under'],
  'BFEC>2.5': ['BetfairExchange', 'over_under', 'closing', '2.5', 'over'],
  'BFEC<2.5': ['BetfairExchange', 'over_under', 'closing', '2.5', 'under'],
  'MaxC>2.5': ['MarketMax', 'over_under', 'closing', '2.5', 'over'],
  'MaxC<2.5': ['MarketMax', 'over_under', 'closing', '2.5', 'under'],
  'AvgC>2.5': ['MarketAvg', 'over_under', 'closing', '2.5', 'over'],
  'AvgC<2.5': ['MarketAvg', 'over_under', 'closing', '2.5', 'under'],
};

const FD_AH_GROUPS: Array<{
  lineCol: string;
  timing: 'opening' | 'closing';
  entries: Array<[col: string, bookmaker: string, outcome: 'H' | 'A']>;
}> = [
  {
    lineCol: 'AHh',
    timing: 'opening',
    entries: [
      ['B365AHH', 'B365', 'H'],
      ['B365AHA', 'B365', 'A'],
      ['PAHH', 'Pinnacle', 'H'],
      ['PAHA', 'Pinnacle', 'A'],
      ['AvgAHH', 'MarketAvg', 'H'],
      ['AvgAHA', 'MarketAvg', 'A'],
    ],
  },
  {
    lineCol: 'AHCh',
    timing: 'closing',
    entries: [
      ['B365CAHH', 'B365', 'H'],
      ['B365CAHA', 'B365', 'A'],
      ['PCAHH', 'Pinnacle', 'H'],
      ['PCAHA', 'Pinnacle', 'A'],
      ['AvgCAHH', 'MarketAvg', 'H'],
      ['AvgCAHA', 'MarketAvg', 'A'],
    ],
  },
];

function toInt(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toFloat(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toStr(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

/** Parse Football-Data.co.uk dates like DD/MM/YYYY or DD/MM/YY into YYYY-MM-DD */
export function parseFdDate(raw: unknown): string | null {
  const s = toStr(raw);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const day = m[1].padStart(2, '0');
  const month = m[2].padStart(2, '0');
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${year}-${month}-${day}`;
}

export function buildNaturalKey(
  leagueCode: string,
  season: string,
  matchDate: string,
  homeTeam: string,
  awayTeam: string,
): string {
  return `${leagueCode}|${season}|${matchDate}|${homeTeam}|${awayTeam}`;
}

export function computeMarkets(m: MatchUpsertRow): MatchMarketRow {
  const { fthg, ftag, ftr, hthg, htag, htr } = m;

  const total_goals = fthg !== null && ftag !== null ? fthg + ftag : null;
  const h1_goals = hthg !== null && htag !== null ? hthg + htag : null;
  const h2_home = fthg !== null && hthg !== null ? fthg - hthg : null;
  const h2_away = ftag !== null && htag !== null ? ftag - htag : null;
  const h2_goals = h2_home !== null && h2_away !== null ? h2_home + h2_away : null;

  let h2_result: string | null = null;
  if (h2_home !== null && h2_away !== null) {
    h2_result = h2_home > h2_away ? 'H' : h2_home < h2_away ? 'A' : 'D';
  }

  const total_corners =
    m.home_corners !== null && m.away_corners !== null
      ? m.home_corners + m.away_corners
      : null;
  const corner_diff_home =
    m.home_corners !== null && m.away_corners !== null
      ? m.home_corners - m.away_corners
      : null;
  const total_yellows =
    m.home_yellows !== null && m.away_yellows !== null
      ? m.home_yellows + m.away_yellows
      : null;
  const total_reds =
    m.home_reds !== null && m.away_reds !== null
      ? m.home_reds + m.away_reds
      : null;
  const total_cards =
    total_yellows !== null && total_reds !== null
      ? total_yellows + total_reds
      : null;
  const booking_points =
    total_yellows !== null && total_reds !== null
      ? 10 * total_yellows + 25 * total_reds
      : null;
  const total_shots =
    m.home_shots !== null && m.away_shots !== null
      ? m.home_shots + m.away_shots
      : null;
  const total_sot =
    m.home_sot !== null && m.away_sot !== null ? m.home_sot + m.away_sot : null;

  return {
    total_goals,
    dc_1x: ftr ? ftr === 'H' || ftr === 'D' : null,
    dc_x2: ftr ? ftr === 'D' || ftr === 'A' : null,
    dc_12: ftr ? ftr === 'H' || ftr === 'A' : null,
    over_0_5: total_goals !== null ? total_goals > 0.5 : null,
    over_1_5: total_goals !== null ? total_goals > 1.5 : null,
    over_2_5: total_goals !== null ? total_goals > 2.5 : null,
    over_3_5: total_goals !== null ? total_goals > 3.5 : null,
    over_4_5: total_goals !== null ? total_goals > 4.5 : null,
    btts: fthg !== null && ftag !== null ? fthg > 0 && ftag > 0 : null,
    h1_goals,
    h2_goals,
    h2_result,
    ht_ft: htr && ftr ? `${htr}/${ftr}` : null,
    h1_over_0_5: h1_goals !== null ? h1_goals > 0.5 : null,
    h1_over_1_5: h1_goals !== null ? h1_goals > 1.5 : null,
    h2_over_0_5: h2_goals !== null ? h2_goals > 0.5 : null,
    h2_over_1_5: h2_goals !== null ? h2_goals > 1.5 : null,
    home_win_o2_5:
      ftr !== null && total_goals !== null ? ftr === 'H' && total_goals > 2.5 : null,
    away_win_o2_5:
      ftr !== null && total_goals !== null ? ftr === 'A' && total_goals > 2.5 : null,
    home_win_btts:
      ftr !== null && fthg !== null && ftag !== null
        ? ftr === 'H' && fthg > 0 && ftag > 0
        : null,
    away_win_btts:
      ftr !== null && fthg !== null && ftag !== null
        ? ftr === 'A' && fthg > 0 && ftag > 0
        : null,
    home_over_0_5: fthg !== null ? fthg > 0.5 : null,
    home_over_1_5: fthg !== null ? fthg > 1.5 : null,
    away_over_0_5: ftag !== null ? ftag > 0.5 : null,
    away_over_1_5: ftag !== null ? ftag > 1.5 : null,
    home_clean_sheet: ftag !== null ? ftag === 0 : null,
    away_clean_sheet: fthg !== null ? fthg === 0 : null,
    home_win_to_nil: fthg !== null && ftag !== null ? fthg > 0 && ftag === 0 : null,
    away_win_to_nil: fthg !== null && ftag !== null ? ftag > 0 && fthg === 0 : null,
    goals_odd: total_goals !== null ? total_goals % 2 === 1 : null,
    winning_margin: fthg !== null && ftag !== null ? Math.abs(fthg - ftag) : null,
    total_corners,
    corner_diff_home,
    total_yellows,
    total_reds,
    total_cards,
    booking_points,
    has_red_card: total_reds !== null ? total_reds > 0 : null,
    total_shots,
    total_sot,
  };
}

export function parseFootballDataCsv(
  csvText: string,
  leagueCode: string,
  season: string,
): ParsedMatchBundle[] {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const records = parse(cleanText, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  }) as Record<string, string>[];

  const nowIso = new Date().toISOString();
  const bundles: ParsedMatchBundle[] = [];

  for (const row of records) {
    const homeTeam = toStr(row.HomeTeam);
    const awayTeam = toStr(row.AwayTeam);
    const matchDate = parseFdDate(row.Date);
    if (!homeTeam || !awayTeam || !matchDate) continue;

    const match: MatchUpsertRow = {
      league_code: leagueCode,
      season,
      match_date: matchDate,
      kickoff_time: toStr(row.Time),
      home_team: homeTeam,
      away_team: awayTeam,
      referee: toStr(row.Referee),
      fthg: toInt(row.FTHG),
      ftag: toInt(row.FTAG),
      ftr: toStr(row.FTR),
      hthg: toInt(row.HTHG),
      htag: toInt(row.HTAG),
      htr: toStr(row.HTR),
      hxg: toFloat(row.HxG),
      axg: toFloat(row.AxG),
      home_shots: toInt(row.HS),
      away_shots: toInt(row.AS),
      home_sot: toInt(row.HST),
      away_sot: toInt(row.AST),
      home_fouls: toInt(row.HF),
      away_fouls: toInt(row.AF),
      home_corners: toInt(row.HC),
      away_corners: toInt(row.AC),
      home_yellows: toInt(row.HY),
      away_yellows: toInt(row.AY),
      home_reds: toInt(row.HR),
      away_reds: toInt(row.AR),
      updated_at: nowIso,
    };

    const markets = computeMarkets(match);
    const odds: MatchOddsRow[] = [];

    for (const [col, spec] of Object.entries(FD_STATIC_ODDS_MAP)) {
      const price = toFloat(row[col]);
      if (price !== null && price > 1.0) {
        const [bookmaker, market, timing, line, outcome] = spec;
        odds.push({
          source: 'football_data_uk',
          bookmaker,
          market,
          period: 'full_time',
          timing,
          line,
          outcome,
          odds: price,
        });
      }
    }

    for (const grp of FD_AH_GROUPS) {
      const lineVal = toFloat(row[grp.lineCol]);
      if (lineVal === null) continue;
      const lineStr = String(lineVal);
      for (const [col, bookmaker, outcome] of grp.entries) {
        const price = toFloat(row[col]);
        if (price !== null && price > 1.0) {
          odds.push({
            source: 'football_data_uk',
            bookmaker,
            market: 'asian_handicap',
            period: 'full_time',
            timing: grp.timing,
            line: lineStr,
            outcome,
            odds: price,
          });
        }
      }
    }

    bundles.push({
      naturalKey: buildNaturalKey(leagueCode, season, matchDate, homeTeam, awayTeam),
      match,
      markets,
      odds,
    });
  }

  return bundles;
}
