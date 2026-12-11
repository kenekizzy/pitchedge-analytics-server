import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { MatchesService } from './matches.service';

@ApiTags('Football Data & Odds')
@Controller()
export class MatchesController {
  constructor(private readonly matchesService: MatchesService) {}

  @Get('health')
  @ApiOperation({ summary: 'Service health, Supabase table counts, and weekly schedule info' })
  getHealth() {
    return this.matchesService.getHealth();
  }

  @Get('leagues')
  @ApiOperation({ summary: 'List all Top 10 UEFA leagues with match counts and date coverage' })
  listLeagues() {
    return this.matchesService.listLeagues();
  }

  @Get('teams')
  @ApiOperation({ summary: 'List or search teams across leagues and seasons' })
  @ApiQuery({ name: 'league', required: false })
  @ApiQuery({ name: 'season', required: false })
  @ApiQuery({ name: 'q', required: false })
  listTeams(
    @Query('league') league?: string,
    @Query('season') season?: string,
    @Query('q') q?: string,
  ) {
    return this.matchesService.listTeams({ league, season, q });
  }

  @Get('matches')
  @ApiOperation({ summary: 'Search and filter matches across stats, markets, and dates' })
  @ApiQuery({ name: 'league', required: false, description: 'Comma-separated league codes (e.g. E0,SP1)' })
  @ApiQuery({ name: 'season', required: false, description: 'Comma-separated seasons (e.g. 2425,2526)' })
  @ApiQuery({ name: 'team', required: false })
  @ApiQuery({ name: 'home_team', required: false })
  @ApiQuery({ name: 'away_team', required: false })
  @ApiQuery({ name: 'date_from', required: false })
  @ApiQuery({ name: 'date_to', required: false })
  @ApiQuery({ name: 'ftr', required: false, enum: ['H', 'D', 'A'] })
  @ApiQuery({ name: 'btts', required: false, type: Boolean })
  @ApiQuery({ name: 'over_2_5', required: false, type: Boolean })
  @ApiQuery({ name: 'min_goals', required: false, type: Number })
  @ApiQuery({ name: 'max_goals', required: false, type: Number })
  @ApiQuery({ name: 'min_corners', required: false, type: Number })
  @ApiQuery({ name: 'min_cards', required: false, type: Number })
  @ApiQuery({ name: 'has_red_card', required: false, type: Boolean })
  @ApiQuery({ name: 'sort_by', required: false })
  @ApiQuery({ name: 'sort_dir', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  searchMatches(
    @Query('league') league?: string,
    @Query('season') season?: string,
    @Query('team') team?: string,
    @Query('home_team') home_team?: string,
    @Query('away_team') away_team?: string,
    @Query('date_from') date_from?: string,
    @Query('date_to') date_to?: string,
    @Query('ftr') ftr?: string,
    @Query('btts') btts?: string,
    @Query('over_2_5') over_2_5?: string,
    @Query('min_goals') min_goals?: string,
    @Query('max_goals') max_goals?: string,
    @Query('min_corners') min_corners?: string,
    @Query('min_cards') min_cards?: string,
    @Query('has_red_card') has_red_card?: string,
    @Query('sort_by') sort_by?: string,
    @Query('sort_dir') sort_dir?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.matchesService.searchMatches({
      league,
      season,
      team,
      home_team,
      away_team,
      date_from,
      date_to,
      ftr,
      btts,
      over_2_5,
      min_goals,
      max_goals,
      min_corners,
      min_cards,
      has_red_card,
      sort_by,
      sort_dir,
      limit,
      offset,
    });
  }

  @Get('matches/:matchId')
  @ApiOperation({ summary: 'Get full match detail: stats, derived markets, and all odds' })
  getMatchDetail(@Param('matchId', ParseIntPipe) matchId: number) {
    return this.matchesService.getMatchDetail(matchId);
  }

  @Get('matches/:matchId/odds')
  @ApiOperation({ summary: 'Get normalized odds for a specific match with optional filters' })
  @ApiQuery({ name: 'market', required: false })
  @ApiQuery({ name: 'timing', required: false, enum: ['opening', 'closing', 'snapshot'] })
  @ApiQuery({ name: 'bookmaker', required: false })
  @ApiQuery({ name: 'source', required: false })
  @ApiQuery({ name: 'period', required: false })
  getMatchOdds(
    @Param('matchId', ParseIntPipe) matchId: number,
    @Query('market') market?: string,
    @Query('timing') timing?: string,
    @Query('bookmaker') bookmaker?: string,
    @Query('source') source?: string,
    @Query('period') period?: string,
  ) {
    return this.matchesService.getMatchOdds(matchId, {
      market,
      timing,
      bookmaker,
      source,
      period,
    });
  }

  @Get('teams/:teamName/stats')
  @ApiOperation({ summary: 'Get team betting-market profile, prop averages, and recent matches' })
  @ApiQuery({ name: 'league', required: false })
  @ApiQuery({ name: 'season', required: false })
  @ApiQuery({ name: 'venue', required: false, enum: ['all', 'home', 'away'] })
  @ApiQuery({ name: 'last_n', required: false, type: Number })
  getTeamStats(
    @Param('teamName') teamName: string,
    @Query('league') league?: string,
    @Query('season') season?: string,
    @Query('venue') venue?: string,
    @Query('last_n') last_n?: string,
  ) {
    return this.matchesService.getTeamStats(teamName, { league, season, venue, last_n });
  }

  @Get('h2h')
  @ApiOperation({ summary: 'Get head-to-head summary and meeting history between two teams' })
  @ApiQuery({ name: 'team_a', required: true })
  @ApiQuery({ name: 'team_b', required: true })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getHeadToHead(
    @Query('team_a') teamA: string,
    @Query('team_b') teamB: string,
    @Query('limit') limit?: string,
  ) {
    return this.matchesService.getHeadToHead(teamA, teamB, limit);
  }

  @Get('markets/summary')
  @ApiOperation({ summary: 'Aggregate market hit rates and prop averages grouped by league or season' })
  @ApiQuery({ name: 'group_by', required: false, enum: ['league', 'season'] })
  @ApiQuery({ name: 'league', required: false })
  @ApiQuery({ name: 'season', required: false })
  getMarketsSummary(
    @Query('group_by') group_by?: string,
    @Query('league') league?: string,
    @Query('season') season?: string,
  ) {
    return this.matchesService.getMarketsSummary({ group_by, league, season });
  }
}
