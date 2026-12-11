-- ============================================================================
-- Top 10 UEFA European Football Data & Odds Schema for Supabase (PostgreSQL)
-- Run in Supabase SQL Editor or via `supabase db push`
-- ============================================================================

-- 1. Leagues catalog
CREATE TABLE IF NOT EXISTS public.leagues (
    league_code     TEXT PRIMARY KEY,
    league_name     TEXT NOT NULL,
    country         TEXT NOT NULL,
    espn_code       TEXT,
    oddsportal_slug TEXT
);

-- 2. Matches (core results, xG, boxscore stats)
CREATE TABLE IF NOT EXISTS public.matches (
    match_id        BIGSERIAL PRIMARY KEY,
    league_code     TEXT NOT NULL REFERENCES public.leagues(league_code),
    season          TEXT NOT NULL,
    match_date      DATE NOT NULL,
    kickoff_time    TEXT,
    home_team       TEXT NOT NULL,
    away_team       TEXT NOT NULL,
    referee         TEXT,
    fthg            SMALLINT,
    ftag            SMALLINT,
    ftr             TEXT,
    hthg            SMALLINT,
    htag            SMALLINT,
    htr             TEXT,
    hxg             DOUBLE PRECISION,
    axg             DOUBLE PRECISION,
    home_shots      SMALLINT,
    away_shots      SMALLINT,
    home_sot        SMALLINT,
    away_sot        SMALLINT,
    home_fouls      SMALLINT,
    away_fouls      SMALLINT,
    home_corners    SMALLINT,
    away_corners    SMALLINT,
    home_yellows    SMALLINT,
    away_yellows    SMALLINT,
    home_reds       SMALLINT,
    away_reds       SMALLINT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_matches_natural UNIQUE (league_code, season, match_date, home_team, away_team)
);

-- 3. Derived betting market outcomes (1:1 with matches)
CREATE TABLE IF NOT EXISTS public.match_markets (
    match_id            BIGINT PRIMARY KEY REFERENCES public.matches(match_id) ON DELETE CASCADE,
    total_goals         SMALLINT,
    dc_1x               BOOLEAN,
    dc_x2               BOOLEAN,
    dc_12               BOOLEAN,
    over_0_5            BOOLEAN,
    over_1_5            BOOLEAN,
    over_2_5            BOOLEAN,
    over_3_5            BOOLEAN,
    over_4_5            BOOLEAN,
    btts                BOOLEAN,
    h1_goals            SMALLINT,
    h2_goals            SMALLINT,
    h2_result           TEXT,
    ht_ft               TEXT,
    h1_over_0_5         BOOLEAN,
    h1_over_1_5         BOOLEAN,
    h2_over_0_5         BOOLEAN,
    h2_over_1_5         BOOLEAN,
    home_win_o2_5       BOOLEAN,
    away_win_o2_5       BOOLEAN,
    home_win_btts       BOOLEAN,
    away_win_btts       BOOLEAN,
    home_over_0_5       BOOLEAN,
    home_over_1_5       BOOLEAN,
    away_over_0_5       BOOLEAN,
    away_over_1_5       BOOLEAN,
    home_clean_sheet    BOOLEAN,
    away_clean_sheet    BOOLEAN,
    home_win_to_nil     BOOLEAN,
    away_win_to_nil     BOOLEAN,
    goals_odd           BOOLEAN,
    winning_margin      SMALLINT,
    total_corners       SMALLINT,
    corner_diff_home    SMALLINT,
    total_yellows       SMALLINT,
    total_reds          SMALLINT,
    total_cards         SMALLINT,
    booking_points      SMALLINT,
    has_red_card        BOOLEAN,
    total_shots         SMALLINT,
    total_sot           SMALLINT
);

-- 4. Multi-source normalized betting odds (Football-Data.co.uk + OddsPortal + APIs)
CREATE TABLE IF NOT EXISTS public.match_odds (
    odds_id     BIGSERIAL PRIMARY KEY,
    match_id    BIGINT NOT NULL REFERENCES public.matches(match_id) ON DELETE CASCADE,
    source      TEXT NOT NULL,
    bookmaker   TEXT NOT NULL,
    market      TEXT NOT NULL,
    period      TEXT NOT NULL DEFAULT 'full_time',
    timing      TEXT NOT NULL DEFAULT 'opening',
    line        TEXT NOT NULL DEFAULT '',
    outcome     TEXT NOT NULL,
    odds        DOUBLE PRECISION NOT NULL,
    CONSTRAINT uq_match_odds_key UNIQUE (match_id, source, bookmaker, market, period, timing, line, outcome)
);

-- 5. Sync job audit log (weekly cron + manual API triggers)
CREATE TABLE IF NOT EXISTS public.sync_runs (
    run_id          BIGSERIAL PRIMARY KEY,
    trigger_type    TEXT NOT NULL,
    leagues         TEXT[] NOT NULL,
    seasons         TEXT[] NOT NULL,
    status          TEXT NOT NULL,
    matches_synced  INTEGER NOT NULL DEFAULT 0,
    odds_synced     INTEGER NOT NULL DEFAULT 0,
    elapsed_sec     DOUBLE PRECISION,
    error           TEXT,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at     TIMESTAMPTZ
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_matches_league_season ON public.matches (league_code, season);
CREATE INDEX IF NOT EXISTS idx_matches_date ON public.matches (match_date DESC);
CREATE INDEX IF NOT EXISTS idx_matches_home_team ON public.matches (LOWER(home_team));
CREATE INDEX IF NOT EXISTS idx_matches_away_team ON public.matches (LOWER(away_team));
CREATE INDEX IF NOT EXISTS idx_odds_match_market ON public.match_odds (match_id, market, timing);
CREATE INDEX IF NOT EXISTS idx_odds_covering
    ON public.match_odds (match_id, source, bookmaker, market, timing, line, outcome)
    INCLUDE (odds);

-- Flat analytical view combining matches + derived markets + key benchmark odds
CREATE OR REPLACE VIEW public.v_matches_flat AS
SELECT
    m.match_id,
    m.league_code,
    l.league_name,
    l.country,
    m.season,
    m.match_date,
    m.kickoff_time,
    m.home_team,
    m.away_team,
    m.referee,
    m.fthg, m.ftag, m.ftr,
    m.hthg, m.htag, m.htr,
    m.hxg, m.axg,
    m.home_shots, m.away_shots, m.home_sot, m.away_sot,
    m.home_fouls, m.away_fouls, m.home_corners, m.away_corners,
    m.home_yellows, m.away_yellows, m.home_reds, m.away_reds,
    mk.total_goals, mk.dc_1x, mk.dc_x2, mk.dc_12,
    mk.over_0_5, mk.over_1_5, mk.over_2_5, mk.over_3_5, mk.over_4_5, mk.btts,
    mk.h1_goals, mk.h2_goals, mk.h2_result, mk.ht_ft,
    mk.h1_over_0_5, mk.h1_over_1_5, mk.h2_over_0_5, mk.h2_over_1_5,
    mk.home_win_o2_5, mk.away_win_o2_5, mk.home_win_btts, mk.away_win_btts,
    mk.home_over_0_5, mk.home_over_1_5, mk.away_over_0_5, mk.away_over_1_5,
    mk.home_clean_sheet, mk.away_clean_sheet, mk.home_win_to_nil, mk.away_win_to_nil,
    mk.goals_odd, mk.winning_margin,
    mk.total_corners, mk.corner_diff_home,
    mk.total_yellows, mk.total_reds, mk.total_cards, mk.booking_points, mk.has_red_card,
    mk.total_shots, mk.total_sot,
    -- Market Average 1X2 (Opening & Closing)
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='1x2' AND o.timing='opening' AND o.line='' AND o.outcome='H' LIMIT 1) AS avg_open_h,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='1x2' AND o.timing='opening' AND o.line='' AND o.outcome='D' LIMIT 1) AS avg_open_d,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='1x2' AND o.timing='opening' AND o.line='' AND o.outcome='A' LIMIT 1) AS avg_open_a,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='1x2' AND o.timing='closing' AND o.line='' AND o.outcome='H' LIMIT 1) AS avg_close_h,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='1x2' AND o.timing='closing' AND o.line='' AND o.outcome='D' LIMIT 1) AS avg_close_d,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='1x2' AND o.timing='closing' AND o.line='' AND o.outcome='A' LIMIT 1) AS avg_close_a,
    -- Bet365 1X2 (Closing)
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='B365' AND o.market='1x2' AND o.timing='closing' AND o.line='' AND o.outcome='H' LIMIT 1) AS b365_close_h,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='B365' AND o.market='1x2' AND o.timing='closing' AND o.line='' AND o.outcome='D' LIMIT 1) AS b365_close_d,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='B365' AND o.market='1x2' AND o.timing='closing' AND o.line='' AND o.outcome='A' LIMIT 1) AS b365_close_a,
    -- Market Average O/U 2.5 (Opening & Closing)
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='over_under' AND o.timing='opening' AND o.line='2.5' AND o.outcome='over' LIMIT 1) AS avg_open_o25,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='over_under' AND o.timing='opening' AND o.line='2.5' AND o.outcome='under' LIMIT 1) AS avg_open_u25,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='over_under' AND o.timing='closing' AND o.line='2.5' AND o.outcome='over' LIMIT 1) AS avg_close_o25,
    (SELECT o.odds FROM public.match_odds o WHERE o.match_id=m.match_id AND o.source='football_data_uk' AND o.bookmaker='MarketAvg' AND o.market='over_under' AND o.timing='closing' AND o.line='2.5' AND o.outcome='under' LIMIT 1) AS avg_close_u25
FROM public.matches m
JOIN public.leagues l ON l.league_code = m.league_code
LEFT JOIN public.match_markets mk ON mk.match_id = m.match_id;

-- ============================================================================
-- RPC Functions for Fast Server-Side Aggregations
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_leagues_summary()
RETURNS TABLE (
    league_code TEXT,
    league_name TEXT,
    country TEXT,
    espn_code TEXT,
    oddsportal_slug TEXT,
    matches BIGINT,
    seasons_count BIGINT,
    first_match_date DATE,
    last_match_date DATE
)
LANGUAGE sql STABLE AS $$
    SELECT
        l.league_code,
        l.league_name,
        l.country,
        l.espn_code,
        l.oddsportal_slug,
        COUNT(m.match_id) AS matches,
        COUNT(DISTINCT m.season) AS seasons_count,
        MIN(m.match_date) AS first_match_date,
        MAX(m.match_date) AS last_match_date
    FROM public.leagues l
    LEFT JOIN public.matches m ON m.league_code = l.league_code
    GROUP BY l.league_code
    ORDER BY l.league_code;
$$;

CREATE OR REPLACE FUNCTION public.get_teams_directory(
    p_leagues TEXT[] DEFAULT NULL,
    p_seasons TEXT[] DEFAULT NULL,
    p_search  TEXT DEFAULT NULL
)
RETURNS TABLE (
    team TEXT,
    league_code TEXT
)
LANGUAGE sql STABLE AS $$
    WITH scoped AS (
        SELECT home_team, away_team, league_code
        FROM public.matches
        WHERE (p_leagues IS NULL OR league_code = ANY(p_leagues))
          AND (p_seasons IS NULL OR season = ANY(p_seasons))
    ),
    unioned AS (
        SELECT home_team AS team, league_code FROM scoped
        UNION
        SELECT away_team AS team, league_code FROM scoped
    )
    SELECT team, league_code
    FROM unioned
    WHERE p_search IS NULL OR LOWER(team) LIKE '%' || LOWER(p_search) || '%'
    ORDER BY league_code, team;
$$;

CREATE OR REPLACE FUNCTION public.get_markets_summary(
    p_group_by TEXT DEFAULT 'league',
    p_leagues  TEXT[] DEFAULT NULL,
    p_seasons  TEXT[] DEFAULT NULL
)
RETURNS TABLE (
    group_key      TEXT,
    group_label    TEXT,
    matches        BIGINT,
    home_win_pct   NUMERIC,
    draw_pct       NUMERIC,
    away_win_pct   NUMERIC,
    avg_goals      NUMERIC,
    over_1_5_pct   NUMERIC,
    over_2_5_pct   NUMERIC,
    over_3_5_pct   NUMERIC,
    btts_pct       NUMERIC,
    h1_over_0_5_pct NUMERIC,
    avg_corners    NUMERIC,
    avg_yellows    NUMERIC,
    red_card_pct   NUMERIC,
    avg_shots      NUMERIC,
    avg_sot        NUMERIC
)
LANGUAGE sql STABLE AS $$
    SELECT
        CASE WHEN p_group_by = 'season' THEN m.season ELSE m.league_code END AS group_key,
        CASE WHEN p_group_by = 'season' THEN m.season ELSE l.league_name END AS group_label,
        COUNT(*) AS matches,
        ROUND(AVG(CASE WHEN m.ftr = 'H' THEN 100.0 ELSE 0.0 END), 1) AS home_win_pct,
        ROUND(AVG(CASE WHEN m.ftr = 'D' THEN 100.0 ELSE 0.0 END), 1) AS draw_pct,
        ROUND(AVG(CASE WHEN m.ftr = 'A' THEN 100.0 ELSE 0.0 END), 1) AS away_win_pct,
        ROUND(AVG(mk.total_goals)::NUMERIC, 2) AS avg_goals,
        ROUND(AVG(CASE WHEN mk.over_1_5 THEN 100.0 ELSE 0.0 END), 1) AS over_1_5_pct,
        ROUND(AVG(CASE WHEN mk.over_2_5 THEN 100.0 ELSE 0.0 END), 1) AS over_2_5_pct,
        ROUND(AVG(CASE WHEN mk.over_3_5 THEN 100.0 ELSE 0.0 END), 1) AS over_3_5_pct,
        ROUND(AVG(CASE WHEN mk.btts THEN 100.0 ELSE 0.0 END), 1) AS btts_pct,
        ROUND(AVG(CASE WHEN mk.h1_over_0_5 THEN 100.0 ELSE 0.0 END), 1) AS h1_over_0_5_pct,
        ROUND(AVG(mk.total_corners)::NUMERIC, 2) AS avg_corners,
        ROUND(AVG(mk.total_yellows)::NUMERIC, 2) AS avg_yellows,
        ROUND(AVG(CASE WHEN mk.has_red_card THEN 100.0 ELSE 0.0 END), 1) AS red_card_pct,
        ROUND(AVG(mk.total_shots)::NUMERIC, 2) AS avg_shots,
        ROUND(AVG(mk.total_sot)::NUMERIC, 2) AS avg_sot
    FROM public.matches m
    JOIN public.leagues l ON l.league_code = m.league_code
    JOIN public.match_markets mk ON mk.match_id = m.match_id
    WHERE (p_leagues IS NULL OR m.league_code = ANY(p_leagues))
      AND (p_seasons IS NULL OR m.season = ANY(p_seasons))
    GROUP BY 1, 2
    ORDER BY 1;
$$;

-- ============================================================================
-- Seed Top 10 UEFA European Leagues
-- ============================================================================
INSERT INTO public.leagues (league_code, league_name, country, espn_code, oddsportal_slug) VALUES
    ('E0',  'ENG-Premier League',   'England',     'eng.1', 'england-premier-league'),
    ('I1',  'ITA-Serie A',          'Italy',       'ita.1', 'italy-serie-a'),
    ('SP1', 'ESP-La Liga',          'Spain',       'esp.1', 'spain-laliga'),
    ('D1',  'GER-Bundesliga',       'Germany',     'ger.1', 'germany-bundesliga'),
    ('F1',  'FRA-Ligue 1',          'France',      'fra.1', 'france-ligue-1'),
    ('P1',  'POR-Primeira Liga',    'Portugal',    'por.1', 'liga-portugal'),
    ('B1',  'BEL-First Division A', 'Belgium',     'bel.1', 'jupiler-pro-league'),
    ('N1',  'NED-Eredivisie',       'Netherlands', 'ned.1', 'eredivisie'),
    ('T1',  'TUR-Super Lig',        'Turkey',      'tur.1', 'turkey-super-lig'),
    ('G1',  'GRE-Super League',     'Greece',      'gre.1', 'greece-super-league')
ON CONFLICT (league_code) DO UPDATE SET
    league_name     = EXCLUDED.league_name,
    country         = EXCLUDED.country,
    espn_code       = EXCLUDED.espn_code,
    oddsportal_slug = EXCLUDED.oddsportal_slug;

-- ============================================================================
-- Row Level Security (Backend uses SUPABASE_SERVICE_ROLE_KEY which bypasses RLS;
-- anon/authenticated clients can optionally read match/league/odds data)
-- ============================================================================
ALTER TABLE public.leagues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_markets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_odds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_leagues" ON public.leagues;
CREATE POLICY "public_read_leagues" ON public.leagues FOR SELECT USING (true);

DROP POLICY IF EXISTS "public_read_matches" ON public.matches;
CREATE POLICY "public_read_matches" ON public.matches FOR SELECT USING (true);

DROP POLICY IF EXISTS "public_read_match_markets" ON public.match_markets;
CREATE POLICY "public_read_match_markets" ON public.match_markets FOR SELECT USING (true);

DROP POLICY IF EXISTS "public_read_match_odds" ON public.match_odds;
CREATE POLICY "public_read_match_odds" ON public.match_odds FOR SELECT USING (true);
