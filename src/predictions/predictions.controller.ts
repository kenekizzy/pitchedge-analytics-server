import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PredictionsService } from './predictions.service';

@ApiTags('Real-Time Predictions')
@Controller('predictions')
export class PredictionsController {
  constructor(private readonly predictionsService: PredictionsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Compute real-time probabilities across 7 market families (1X2, Double Chance, Goals O/U 0.5–4.5, BTTS, 1H O/U 0.5–2.5, Bookings O/U 2.5–5.5, Corners O/U 6.5–11.5) with Top Picks (no DB writes)',
  })
  @ApiQuery({ name: 'home_team', required: true, example: 'Arsenal' })
  @ApiQuery({ name: 'away_team', required: true, example: 'Liverpool' })
  @ApiQuery({
    name: 'league',
    required: false,
    description: 'Optional domestic league code filter (e.g. E0). Auto-detected if omitted.',
  })
  @ApiQuery({
    name: 'competition',
    required: false,
    description:
      'Optional competition code (e.g. UCL, UEL, UECL, ENG_FA, ENG_EFL, ESP_CDR, GER_DFB) for ESPN summary enrichment & domestic cup mode',
  })
  @ApiQuery({
    name: 'last_n',
    required: false,
    type: Number,
    description: 'Recent matches per team to evaluate (default 40, range 10–100)',
  })
  @ApiQuery({
    name: 'as_of',
    required: false,
    description:
      'Optional YYYY-MM-DD cutoff (uses strictly matches before as_of and skips live injuries for leakage-free testing)',
  })
  @ApiQuery({
    name: 'kickoff_utc',
    required: false,
    description: 'Optional ISO kickoff timestamp for accurate rest-days calculation',
  })
  @ApiQuery({
    name: 'espn_event_id',
    required: false,
    description: 'Optional ESPN event ID to pull match-specific injuries and pre-match market odds',
  })
  @ApiQuery({
    name: 'referee',
    required: false,
    description: 'Optional match referee name for Empirical-Bayes card propensity adjustment',
  })
  @ApiQuery({ name: 'home_coach', required: false, description: 'Optional home coach name override' })
  @ApiQuery({ name: 'away_coach', required: false, description: 'Optional away coach name override' })
  @ApiQuery({
    name: 'coach_h2h_home_wins',
    required: false,
    type: Number,
    description: 'Optional manual override: home coach H2H wins vs away coach',
  })
  @ApiQuery({
    name: 'coach_h2h_draws',
    required: false,
    type: Number,
    description: 'Optional manual override: coach H2H draws',
  })
  @ApiQuery({
    name: 'coach_h2h_away_wins',
    required: false,
    type: Number,
    description: 'Optional manual override: away coach H2H wins vs home coach',
  })
  @ApiQuery({
    name: 'include_injuries',
    required: false,
    type: Boolean,
    description: 'Fetch and apply live ESPN injury reports (default true when as_of is not set)',
  })
  @ApiQuery({
    name: 'include_score_matrix',
    required: false,
    type: Boolean,
    description: 'Include 6x6 scoreline probability percentage grid (0–5 goals each)',
  })
  predictMatchup(
    @Query('home_team') home_team?: string,
    @Query('away_team') away_team?: string,
    @Query('league') league?: string,
    @Query('competition') competition?: string,
    @Query('last_n') last_n?: string,
    @Query('as_of') as_of?: string,
    @Query('kickoff_utc') kickoff_utc?: string,
    @Query('espn_event_id') espn_event_id?: string,
    @Query('referee') referee?: string,
    @Query('home_coach') home_coach?: string,
    @Query('away_coach') away_coach?: string,
    @Query('coach_h2h_home_wins') coach_h2h_home_wins?: string,
    @Query('coach_h2h_draws') coach_h2h_draws?: string,
    @Query('coach_h2h_away_wins') coach_h2h_away_wins?: string,
    @Query('include_injuries') include_injuries?: string,
    @Query('include_score_matrix') include_score_matrix?: string,
  ) {
    return this.predictionsService.predictMatchup({
      home_team,
      away_team,
      league,
      competition,
      last_n,
      as_of,
      kickoff_utc,
      espn_event_id,
      referee,
      home_coach,
      away_coach,
      coach_h2h_home_wins,
      coach_h2h_draws,
      coach_h2h_away_wins,
      include_injuries,
      include_score_matrix,
    });
  }

  @Get('daily-top')
  @ApiOperation({
    summary:
      'Scan upcoming UEFA, Top 10 leagues, Big 5 sub-leagues, and domestic cup fixtures and return the Top N (default 10) most probable markets grouped by day',
  })
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description: 'Lookahead window in days (default 7, range 1–14)',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Top picks to return per day (default 10, range 1–30)',
  })
  @ApiQuery({
    name: 'mode',
    required: false,
    enum: ['actionable', 'raw'],
    description:
      'actionable (default): best picks <= 87% (odds >= ~1.15); raw: highest raw probability across all lines',
  })
  @ApiQuery({
    name: 'market',
    required: false,
    enum: [
      'MATCH_RESULT_1X2',
      'DOUBLE_CHANCE',
      'GOALS_OVER_UNDER',
      'BTTS',
      'FIRST_HALF_OVER_UNDER',
      'BOOKINGS_OVER_UNDER',
      'CORNERS_OVER_UNDER',
    ],
    description: 'Optional market family filter',
  })
  @ApiQuery({
    name: 'league',
    required: false,
    description:
      'Optional comma-separated league/competition filter (e.g. UCL,E0,E1,ENG_FA,ENG_EFL,SP2)',
  })
  @ApiQuery({
    name: 'category',
    required: false,
    description:
      'Optional comma-separated category filter: uefa, top_league, sub_league, domestic_cup',
  })
  @ApiQuery({
    name: 'fresh',
    required: false,
    type: Boolean,
    description: 'Bypass 10-minute RAM cache and recompute fresh',
  })
  getDailyTopPicks(
    @Query('days') days?: string,
    @Query('limit') limit?: string,
    @Query('mode') mode?: string,
    @Query('market') market?: string,
    @Query('league') league?: string,
    @Query('category') category?: string,
    @Query('fresh') fresh?: string,
  ) {
    return this.predictionsService.getDailyTopPicks({
      days,
      limit,
      mode,
      market,
      league,
      category,
      fresh,
    });
  }
}
