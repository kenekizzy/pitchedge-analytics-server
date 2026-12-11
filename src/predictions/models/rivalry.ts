/**
 * Top 10 UEFA European Football Rivalry & Derby Engine.
 * Detects curated derbies/historic rivalries across all 10 leagues AND
 * data-driven heated rivalries from historical H2H card intensity.
 */

import { clamp, roundTo } from './math-utils';

export type RivalryTier = 'fierce' | 'major' | 'local' | 'heated_h2h' | 'none';

export interface RivalryProfile {
  is_rivalry: boolean;
  name: string | null;
  tier: RivalryTier;
  intensity: number; // 0.0 to 1.0
  source: 'curated_derby' | 'h2h_card_intensity' | 'none';
  adjustments: {
    cards_multiplier: number;
    parity_compression: number;
    rho_shift: number;
    h2h_cap_bonus: number;
  };
}

interface CuratedRivalry {
  teams: [string, string];
  name: string;
  tier: 'fierce' | 'major' | 'local';
}

const CURATED_RIVALRIES: CuratedRivalry[] = [
  // England (E0)
  { teams: ['Arsenal', 'Tottenham'], name: 'North London Derby', tier: 'fierce' },
  { teams: ['Liverpool', 'Man United'], name: 'North-West Derby', tier: 'fierce' },
  { teams: ['Liverpool', 'Everton'], name: 'Merseyside Derby', tier: 'fierce' },
  { teams: ['Man City', 'Man United'], name: 'Manchester Derby', tier: 'fierce' },
  { teams: ['Arsenal', 'Chelsea'], name: 'London Derby (Arsenal vs Chelsea)', tier: 'major' },
  { teams: ['Chelsea', 'Tottenham'], name: 'London Derby (Chelsea vs Spurs)', tier: 'fierce' },
  { teams: ['Liverpool', 'Man City'], name: 'Modern Title Rivalry', tier: 'major' },
  { teams: ['Arsenal', 'Man City'], name: 'Title Rivalry', tier: 'major' },
  { teams: ['Arsenal', 'Man United'], name: 'Historic English Rivalry', tier: 'major' },
  { teams: ['Chelsea', 'Fulham'], name: 'West London Derby', tier: 'local' },
  { teams: ['Chelsea', 'Brentford'], name: 'West London Derby', tier: 'local' },
  { teams: ['Fulham', 'Brentford'], name: 'West London Derby', tier: 'local' },
  { teams: ['Tottenham', 'West Ham'], name: 'London Derby', tier: 'major' },
  { teams: ['Crystal Palace', 'Brighton'], name: 'M23 Derby', tier: 'major' },
  { teams: ['Leeds', 'Man United'], name: 'Roses Rivalry', tier: 'fierce' },
  { teams: ['Newcastle', 'Sunderland'], name: 'Tyne-Wear Derby', tier: 'fierce' },
  { teams: ['Aston Villa', 'Wolves'], name: 'West Midlands Derby', tier: 'local' },
  { teams: ["Nott'm Forest", 'Leicester'], name: 'East Midlands Derby', tier: 'local' },

  // Spain (SP1)
  { teams: ['Real Madrid', 'Barcelona'], name: 'El Clásico', tier: 'fierce' },
  { teams: ['Real Madrid', 'Ath Madrid'], name: 'El Derbi Madrileño', tier: 'fierce' },
  { teams: ['Ath Bilbao', 'Sociedad'], name: 'Basque Derby (Euskal Derbia)', tier: 'fierce' },
  { teams: ['Sevilla', 'Betis'], name: 'El Gran Derbi (Seville Derby)', tier: 'fierce' },
  { teams: ['Barcelona', 'Espanol'], name: 'Derbi Barceloní', tier: 'fierce' },
  { teams: ['Barcelona', 'Ath Madrid'], name: 'Spanish Heavyweight Rivalry', tier: 'major' },
  { teams: ['Valencia', 'Villarreal'], name: 'Valencian Community Derby', tier: 'major' },
  { teams: ['Valencia', 'Levante'], name: 'Derbi del Turia', tier: 'major' },
  { teams: ['Ath Madrid', 'Getafe'], name: 'South Madrid Derby', tier: 'local' },
  { teams: ['Real Madrid', 'Ath Bilbao'], name: 'El Viejo Clásico', tier: 'major' },

  // Italy (I1)
  { teams: ['Inter', 'Milan'], name: 'Derby della Madonnina', tier: 'fierce' },
  { teams: ['Inter', 'Juventus'], name: "Derby d'Italia", tier: 'fierce' },
  { teams: ['Roma', 'Lazio'], name: 'Derby della Capitale', tier: 'fierce' },
  { teams: ['Juventus', 'Torino'], name: 'Derby della Mole', tier: 'fierce' },
  { teams: ['Milan', 'Juventus'], name: 'Italian Classic Rivalry', tier: 'major' },
  { teams: ['Napoli', 'Roma'], name: 'Derby del Sole', tier: 'major' },
  { teams: ['Napoli', 'Juventus'], name: 'North vs South Rivalry', tier: 'fierce' },
  { teams: ['Fiorentina', 'Juventus'], name: 'Historic Italian Rivalry', tier: 'major' },
  { teams: ['Genoa', 'Sampdoria'], name: 'Derby della Lanterna', tier: 'fierce' },
  { teams: ['Atalanta', 'Milan'], name: 'Lombardy Derby', tier: 'local' },
  { teams: ['Atalanta', 'Inter'], name: 'Lombardy Derby', tier: 'local' },

  // Germany (D1)
  { teams: ['Bayern Munich', 'Dortmund'], name: 'Der Klassiker', tier: 'fierce' },
  { teams: ['Dortmund', 'Schalke 04'], name: 'Revierderby', tier: 'fierce' },
  { teams: ['Dortmund', 'Bochum'], name: 'Little Revierderby', tier: 'major' },
  { teams: ['FC Koln', "M'gladbach"], name: 'Rheinderby', tier: 'fierce' },
  { teams: ['FC Koln', 'Leverkusen'], name: 'Rhine Derby', tier: 'major' },
  { teams: ['Bayern Munich', 'Leverkusen'], name: 'Bundesliga Title Rivalry', tier: 'major' },
  { teams: ['Bayern Munich', 'RB Leipzig'], name: 'Bundesliga Top Clash', tier: 'local' },
  { teams: ['Hamburg', 'Werder Bremen'], name: 'Nordderby', tier: 'fierce' },
  { teams: ['Hamburg', 'St Pauli'], name: 'Hamburg City Derby', tier: 'fierce' },
  { teams: ['Stuttgart', 'Freiburg'], name: 'Baden-Württemberg Derby', tier: 'local' },
  { teams: ['Ein Frankfurt', 'Mainz'], name: 'Rhein-Main Derby', tier: 'local' },
  { teams: ['Union Berlin', 'Hertha'], name: 'Berlin Derby', tier: 'fierce' },

  // France (F1)
  { teams: ['Paris SG', 'Marseille'], name: 'Le Classique', tier: 'fierce' },
  { teams: ['Lyon', 'Marseille'], name: 'Choc des Olympiques', tier: 'fierce' },
  { teams: ['Lyon', 'St Etienne'], name: 'Derby Rhône-Alpes', tier: 'fierce' },
  { teams: ['Lens', 'Lille'], name: 'Derby du Nord', tier: 'fierce' },
  { teams: ['Nice', 'Monaco'], name: "Derby de la Côte d'Azur", tier: 'major' },
  { teams: ['Rennes', 'Nantes'], name: 'Derby Breton', tier: 'major' },
  { teams: ['Paris SG', 'Lyon'], name: 'French Heavyweight Rivalry', tier: 'major' },
  { teams: ['Paris SG', 'Monaco'], name: 'French Title Rivalry', tier: 'local' },

  // Portugal (P1)
  { teams: ['Benfica', 'Porto'], name: 'O Clássico', tier: 'fierce' },
  { teams: ['Benfica', 'Sp Lisbon'], name: 'Derby de Lisboa', tier: 'fierce' },
  { teams: ['Porto', 'Sp Lisbon'], name: 'Portuguese Big Three Rivalry', tier: 'fierce' },
  { teams: ['Sp Braga', 'Guimaraes'], name: 'Derby do Minho', tier: 'fierce' },
  { teams: ['Porto', 'Boavista'], name: 'Derby da Invicta', tier: 'major' },

  // Belgium (B1)
  { teams: ['Anderlecht', 'Club Brugge'], name: 'De Topper', tier: 'fierce' },
  { teams: ['Anderlecht', 'Standard'], name: 'Le Clasico Belge', tier: 'fierce' },
  { teams: ['Club Brugge', 'Cercle Brugge'], name: 'Bruges Derby', tier: 'fierce' },
  { teams: ['Anderlecht', 'St. Gilloise'], name: 'Brussels Derby', tier: 'major' },
  { teams: ['Club Brugge', 'Gent'], name: 'Battle of Flanders', tier: 'major' },
  { teams: ['Club Brugge', 'Antwerp'], name: 'Flemish Rivalry', tier: 'major' },
  { teams: ['Genk', 'St Truiden'], name: 'Limburg Derby', tier: 'major' },

  // Netherlands (N1)
  { teams: ['Ajax', 'Feyenoord'], name: 'De Klassieker', tier: 'fierce' },
  { teams: ['Ajax', 'PSV Eindhoven'], name: 'De Topper', tier: 'fierce' },
  { teams: ['PSV Eindhoven', 'Feyenoord'], name: 'Dutch Big Three Rivalry', tier: 'major' },
  { teams: ['Feyenoord', 'Sparta Rotterdam'], name: 'Rotterdam Derby', tier: 'major' },
  { teams: ['Twente', 'Heracles'], name: 'Twentse Derby', tier: 'major' },
  { teams: ['Ajax', 'Utrecht'], name: 'Dutch Regional Rivalry', tier: 'local' },

  // Turkey (T1)
  { teams: ['Galatasaray', 'Fenerbahce'], name: 'Intercontinental Derby', tier: 'fierce' },
  { teams: ['Galatasaray', 'Besiktas'], name: 'Istanbul Derby', tier: 'fierce' },
  { teams: ['Fenerbahce', 'Besiktas'], name: 'Istanbul Derby', tier: 'fierce' },
  { teams: ['Trabzonspor', 'Fenerbahce'], name: 'Turkish Title Rivalry', tier: 'fierce' },
  { teams: ['Trabzonspor', 'Galatasaray'], name: 'Turkish Heavyweight Rivalry', tier: 'major' },

  // Greece (G1)
  { teams: ['Olympiakos', 'Panathinaikos'], name: 'Derby of the Eternal Enemies', tier: 'fierce' },
  { teams: ['AEK', 'Panathinaikos'], name: 'Athens Derby', tier: 'fierce' },
  { teams: ['Olympiakos', 'AEK'], name: 'Greek Big Clash', tier: 'fierce' },
  { teams: ['PAOK', 'Aris'], name: 'Thessaloniki Derby', tier: 'fierce' },
  { teams: ['PAOK', 'Olympiakos'], name: 'North vs South Greek Rivalry', tier: 'fierce' },
];

const TIER_INTENSITY: Record<'fierce' | 'major' | 'local', number> = {
  fierce: 1.0,
  major: 0.7,
  local: 0.45,
};

function pairKey(a: string, b: string): string {
  const la = a.trim().toLowerCase();
  const lb = b.trim().toLowerCase();
  return la < lb ? `${la}|${lb}` : `${lb}|${la}`;
}

const RIVALRY_LOOKUP = new Map<string, CuratedRivalry>(
  CURATED_RIVALRIES.map((r) => [pairKey(r.teams[0], r.teams[1]), r]),
);

function buildAdjustments(intensity: number) {
  const i = clamp(intensity, 0, 1);
  return {
    cards_multiplier: roundTo(1.0 + 0.18 * i, 3),
    parity_compression: roundTo(0.06 * i, 4),
    rho_shift: roundTo(-0.025 * i, 4),
    h2h_cap_bonus: roundTo(0.04 * i, 4),
  };
}

/**
 * Evaluate rivalry profile for any matchup.
 * 1. Checks curated Top 10 UEFA derby/rivalry catalog.
 * 2. Falls back to data-detected heated rivalry when >= 4 H2H meetings average >= 1.28x league cards.
 */
export function evaluateRivalry(params: {
  homeTeam: string;
  awayTeam: string;
  h2hMeetings: number;
  h2hAvgCards: number | null;
  leagueAvgCards: number;
}): RivalryProfile {
  const curated = RIVALRY_LOOKUP.get(pairKey(params.homeTeam, params.awayTeam));
  if (curated) {
    const intensity = TIER_INTENSITY[curated.tier];
    return {
      is_rivalry: true,
      name: curated.name,
      tier: curated.tier,
      intensity,
      source: 'curated_derby',
      adjustments: buildAdjustments(intensity),
    };
  }

  // Data-driven heated matchup detection from historical H2H disciplinary intensity
  if (
    params.h2hMeetings >= 4 &&
    params.h2hAvgCards !== null &&
    params.leagueAvgCards > 0 &&
    params.h2hAvgCards / params.leagueAvgCards >= 1.28
  ) {
    const ratio = params.h2hAvgCards / params.leagueAvgCards;
    const intensity = clamp(roundTo((ratio - 1.15) * 0.9, 2), 0.25, 0.6);
    return {
      is_rivalry: true,
      name: 'Heated Historical Matchup',
      tier: 'heated_h2h',
      intensity,
      source: 'h2h_card_intensity',
      adjustments: buildAdjustments(intensity),
    };
  }

  return {
    is_rivalry: false,
    name: null,
    tier: 'none',
    intensity: 0,
    source: 'none',
    adjustments: {
      cards_multiplier: 1.0,
      parity_compression: 0,
      rho_shift: 0,
      h2h_cap_bonus: 0,
    },
  };
}
