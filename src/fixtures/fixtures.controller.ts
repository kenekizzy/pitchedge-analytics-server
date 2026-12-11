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
      'Fetch upcoming matches across UCL, UEL, UECL, and Top 10 UEFA domestic leagues from ESPN with canonical DB team name resolution',
  })
  @ApiQuery({
    name: 'league',
    required: false,
    description:
      'Comma-separated competition/league codes (e.g. UCL,UEL,UECL,E0,SP1). Defaults to all UEFA club competitions + Top 10 leagues.',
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
    @Query('days') days?: string,
    @Query('include_live') include_live?: string,
    @Query('fresh') fresh?: string,
  ) {
    return this.fixturesService.getUpcomingFixtures({
      league,
      days,
      include_live,
      fresh,
    });
  }
}
