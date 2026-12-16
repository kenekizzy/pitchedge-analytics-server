import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { FixturesService } from './fixtures.service';

@ApiTags('Upcoming Fixtures')
@Controller('fixtures')
export class FixturesController {
  constructor(private readonly fixturesService: FixturesService) {}

  @Get('upcoming')
  @ApiOperation({
    summary:
      'Fetch upcoming matches across UEFA competitions, Top 10 domestic leagues, Big 5 sub-leagues (incl. England Tiers 2–4), and all 10 nations\' domestic cups from ESPN with canonical DB team resolution',
  })
  @ApiQuery({
    name: 'league',
    required: false,
    description:
      'Comma-separated competition/league codes (e.g. UCL,E0,E1,ENG_FA,ENG_EFL,SP2). Defaults to all competitions.',
  })
  @ApiQuery({
    name: 'category',
    required: false,
    description:
      'Comma-separated category filter: uefa, top_league, sub_league, domestic_cup',
  })
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description: 'Lookahead window in days (default 10, range 1–21)',
  })
  @ApiQuery({
    name: 'include_live',
    required: false,
    type: Boolean,
    description: 'Include currently live matches (default true)',
  })
  @ApiQuery({
    name: 'fresh',
    required: false,
    type: Boolean,
    description: 'Bypass 10-minute in-memory cache and fetch fresh data from ESPN',
  })
  getUpcomingFixtures(
    @Query('league') league?: string,
    @Query('category') category?: string,
    @Query('days') days?: string,
    @Query('include_live') include_live?: string,
    @Query('fresh') fresh?: string,
  ) {
    return this.fixturesService.getUpcomingFixtures({
      league,
      category,
      days,
      include_live,
      fresh,
    });
  }
}
