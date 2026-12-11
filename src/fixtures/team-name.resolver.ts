/**
 * Maps ESPN display team names (e.g. "Manchester United", "Atlético Madrid", "Paris Saint-Germain")
 * to canonical Football-Data.co.uk team names stored in `public.matches` (e.g. "Man United", "Ath Madrid", "Paris SG").
 */

const STOP_WORDS = new Set([
  'fc',
  'cf',
  'sc',
  'ac',
  'as',
  'ss',
  'us',
  'ud',
  'cd',
  'rc',
  'rcd',
  'ca',
  'sv',
  'vfl',
  'vfb',
  'tsg',
  'fsv',
  'ogc',
  'aj',
  'sco',
  'hsc',
  'sl',
  'gd',
  'kv',
  'krc',
  'kaa',
  'rsc',
  'kvc',
  'afc',
  'fk',
  'sk',
  'bc',
  'cfc',
  ' calcio',
  '1',
  '04',
  '05',
  '1846',
  '1907',
  '29',
  'de',
  'da',
  'do',
  'la',
  'el',
  'the',
]);

/**
 * Curated alias map: normalized ESPN name -> ordered candidate Football-Data.co.uk names.
 * Only candidates present in the league's actual DB team list are selected.
 */
const ALIAS_MAP: Record<string, string[]> = {
  // England (E0)
  'manchester united': ['Man United'],
  'manchester city': ['Man City'],
  'wolverhampton wanderers': ['Wolves'],
  'nottingham forest': ["Nott'm Forest"],
  'tottenham hotspur': ['Tottenham'],
  'newcastle united': ['Newcastle'],
  'west ham united': ['West Ham'],
  'brighton hove albion': ['Brighton'],
  'brighton and hove albion': ['Brighton'],
  'afc bournemouth': ['Bournemouth'],
  'leicester city': ['Leicester'],
  'ipswich town': ['Ipswich'],
  'leeds united': ['Leeds'],
  'sheffield united': ['Sheffield United'],
  'luton town': ['Luton'],
  'norwich city': ['Norwich'],
  'west bromwich albion': ['West Brom'],
  // Spain (SP1)
  'atletico madrid': ['Ath Madrid'],
  'atletico de madrid': ['Ath Madrid'],
  'athletic club': ['Ath Bilbao'],
  'athletic bilbao': ['Ath Bilbao'],
  'real betis': ['Betis'],
  'celta vigo': ['Celta'],
  'rc celta': ['Celta'],
  'real sociedad': ['Sociedad'],
  'rcd espanyol': ['Espanol'],
  espanyol: ['Espanol'],
  'rayo vallecano': ['Vallecano'],
  'deportivo alaves': ['Alaves'],
  'real valladolid': ['Valladolid'],
  'real mallorca': ['Mallorca'],
  'rcd mallorca': ['Mallorca'],
  'real oviedo': ['Oviedo'],
  // Italy (I1)
  internazionale: ['Inter'],
  'inter milan': ['Inter'],
  'ac milan': ['Milan'],
  'as roma': ['Roma'],
  'ss lazio': ['Lazio'],
  'hellas verona': ['Verona'],
  // Germany (D1)
  'fc bayern munchen': ['Bayern Munich'],
  'fc bayern munich': ['Bayern Munich'],
  'bayern munich': ['Bayern Munich'],
  'borussia dortmund': ['Dortmund'],
  'bayer leverkusen': ['Leverkusen'],
  'bayer 04 leverkusen': ['Leverkusen'],
  'eintracht frankfurt': ['Ein Frankfurt'],
  'borussia monchengladbach': ["M'gladbach"],
  '1 fsv mainz 05': ['Mainz'],
  'mainz 05': ['Mainz'],
  '1 fc union berlin': ['Union Berlin'],
  '1 fc heidenheim 1846': ['Heidenheim'],
  '1 fc koln': ['FC Koln'],
  'fc cologne': ['FC Koln'],
  'fc st pauli': ['St Pauli'],
  'st pauli': ['St Pauli'],
  'hamburger sv': ['Hamburg'],
  'sv werder bremen': ['Werder Bremen'],
  // France (F1)
  'paris saint germain': ['Paris SG'],
  'paris st germain': ['Paris SG'],
  'olympique de marseille': ['Marseille'],
  'olympique marseille': ['Marseille'],
  'olympique lyonnais': ['Lyon'],
  'olympique lyon': ['Lyon'],
  'as monaco': ['Monaco'],
  'losc lille': ['Lille'],
  'stade rennais': ['Rennes'],
  'rc strasbourg alsace': ['Strasbourg'],
  'stade brestois 29': ['Brest'],
  'stade de reims': ['Reims'],
  'as saint etienne': ['St Etienne'],
  'saint etienne': ['St Etienne'],
  'le havre ac': ['Le Havre'],
  // Portugal (P1)
  'sporting cp': ['Sp Lisbon'],
  'sporting lisbon': ['Sp Lisbon'],
  'sc braga': ['Sp Braga'],
  braga: ['Sp Braga'],
  'sporting braga': ['Sp Braga'],
  'vitoria sc': ['Guimaraes'],
  'vitoria guimaraes': ['Guimaraes'],
  'vitoria de guimaraes': ['Guimaraes'],
  'estrela da amadora': ['Estrela'],
  'estrela amadora': ['Estrela'],
  'gd estoril praia': ['Estoril'],
  'estoril praia': ['Estoril'],
  'avs futebol sad': ['AVS'],
  // Belgium (B1)
  'union saint gilloise': ['St. Gilloise', 'Union SG'],
  'royale union saint gilloise': ['St. Gilloise', 'Union SG'],
  'club brugge kv': ['Club Brugge'],
  'standard liege': ['Standard'],
  'sint truidense vv': ['St Truiden'],
  'sint truiden': ['St Truiden'],
  stvv: ['St Truiden'],
  'royal antwerp': ['Antwerp'],
  'k beerschot va': ['Beerschot VA'],
  'beerschot': ['Beerschot VA'],
  'oh leuven': ['Oud-Heverlee Leuven'],
  'oud heverlee leuven': ['Oud-Heverlee Leuven'],
  // Netherlands (N1)
  psv: ['PSV Eindhoven'],
  'psv eindhoven': ['PSV Eindhoven'],
  'afc ajax': ['Ajax'],
  'feyenoord rotterdam': ['Feyenoord'],
  az: ['AZ Alkmaar'],
  'az alkmaar': ['AZ Alkmaar'],
  'nec nijmegen': ['Nijmegen'],
  nec: ['Nijmegen'],
  'fortuna sittard': ['For Sittard', 'Fortuna Sittard'],
  'pec zwolle': ['Zwolle'],
  'heracles almelo': ['Heracles'],
  'rkc waalwijk': ['Waalwijk'],
  'almere city fc': ['Almere City'],
  'excelsior rotterdam': ['Excelsior'],
  // Turkey (T1)
  'istanbul basaksehir': ['Buyuksehyr', 'Basaksehir'],
  basaksehir: ['Buyuksehyr', 'Basaksehir'],
  'caykur rizespor': ['Rizespor'],
  'gaziantep fk': ['Gaziantep'],
  goztepe: ['Goztep', 'Goztepe'],
  'adana demirspor': ['Ad. Demirspor'],
  'bodrum fk': ['Bodrumspor', 'Bodrum'],
  'fatih karagumruk': ['Karagumruk'],
  // Greece (G1)
  olympiacos: ['Olympiakos'],
  'olympiacos piraeus': ['Olympiakos'],
  'aek athens': ['AEK'],
  'paok salonika': ['PAOK'],
  'paok thessaloniki': ['PAOK'],
  'aris thessaloniki': ['Aris'],
  'atromitos athens': ['Atromitos'],
  levadiakos: ['Levadeiakos', 'Levadiakos'],
  'pas lamia': ['Lamia'],
  'athens kallithea': ['Kallithea'],
};

export function normalizeName(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ıİ]/g, 'i')
    .replace(/[şŞ]/g, 's')
    .replace(/[ğĞ]/g, 'g')
    .replace(/[üÜ]/g, 'u')
    .replace(/[öÖ]/g, 'o')
    .replace(/[çÇ]/g, 'c')
    .replace(/[øØ]/g, 'o')
    .replace(/['’`.&/-]+/g, ' ')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function significantTokens(norm: string): string[] {
  return norm.split(' ').filter((tok) => tok.length > 1 && !STOP_WORDS.has(tok));
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

export interface ResolvedTeamName {
  dbName: string;
  matched: boolean;
}

export function resolveEspnTeamToDb(espnName: string, dbTeams: string[]): ResolvedTeamName {
  if (!dbTeams.length) {
    return { dbName: espnName, matched: false };
  }

  const lowerToDb = new Map<string, string>();
  const normToDb = new Map<string, string>();
  for (const t of dbTeams) {
    lowerToDb.set(t.toLowerCase(), t);
    normToDb.set(normalizeName(t), t);
  }

  // Tier 1: Exact case-insensitive or diacritic-normalized match
  const exact = lowerToDb.get(espnName.trim().toLowerCase());
  if (exact) return { dbName: exact, matched: true };

  const normEspn = normalizeName(espnName);
  const normExact = normToDb.get(normEspn);
  if (normExact) return { dbName: normExact, matched: true };

  // Tier 2: Curated alias map
  const aliases = ALIAS_MAP[normEspn];
  if (aliases) {
    for (const candidate of aliases) {
      const hit = lowerToDb.get(candidate.toLowerCase()) ?? normToDb.get(normalizeName(candidate));
      if (hit) return { dbName: hit, matched: true };
    }
  }

  // Tier 3: Token containment + Dice bigram similarity against league's DB teams
  const espnTokens = significantTokens(normEspn);
  const espnCompact = espnTokens.join(' ') || normEspn;

  let bestTeam: string | null = null;
  let bestScore = 0;

  for (const dbTeam of dbTeams) {
    const normDb = normalizeName(dbTeam);
    const dbTokens = significantTokens(normDb);
    const dbCompact = dbTokens.join(' ') || normDb;

    if (espnCompact === dbCompact) {
      return { dbName: dbTeam, matched: true };
    }

    // Check strong token containment (e.g. "bologna fc 1909" contains "bologna")
    let score = diceSimilarity(espnCompact, dbCompact);

    if (dbTokens.length > 0 && espnTokens.length > 0) {
      const matchedDbTokens = dbTokens.filter((dt) =>
        espnTokens.some((et) => et === dt || (dt.length >= 4 && et.startsWith(dt))),
      );
      const tokenRecall = matchedDbTokens.length / dbTokens.length;
      if (tokenRecall === 1.0) {
        score = Math.max(score, 0.88);
      } else if (tokenRecall > 0) {
        score = Math.max(score, 0.5 * tokenRecall + 0.5 * score);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestTeam = dbTeam;
    }
  }

  if (bestTeam && bestScore >= 0.58) {
    return { dbName: bestTeam, matched: true };
  }

  return { dbName: espnName, matched: false };
}
