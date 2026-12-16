-- ============================================================================
-- Seed Sub-Leagues (Big 5 Tier 2 + England Tiers 3-4)
-- Run in Supabase SQL Editor or via `supabase db push`
-- ============================================================================

INSERT INTO public.leagues (league_code, league_name, country, espn_code, oddsportal_slug) VALUES
    ('E1',  'ENG-EFL Championship', 'England', 'eng.2', 'england-championship'),
    ('E2',  'ENG-League One',       'England', 'eng.3', 'england-league-one'),
    ('E3',  'ENG-League Two',       'England', 'eng.4', 'england-league-two'),
    ('I2',  'ITA-Serie B',          'Italy',   'ita.2', 'italy-serie-b'),
    ('SP2', 'ESP-La Liga 2',        'Spain',   'esp.2', 'spain-laliga2'),
    ('D2',  'GER-2. Bundesliga',    'Germany', 'ger.2', 'germany-2-bundesliga'),
    ('F2',  'FRA-Ligue 2',          'France',  'fra.2', 'france-ligue-2')
ON CONFLICT (league_code) DO UPDATE SET
    league_name     = EXCLUDED.league_name,
    country         = EXCLUDED.country,
    espn_code       = EXCLUDED.espn_code,
    oddsportal_slug = EXCLUDED.oddsportal_slug;
