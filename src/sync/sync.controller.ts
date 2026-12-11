import { Body, Controller, Get, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { TriggerSyncDto } from './dto/sync-request.dto';
import { DEFAULT_LEAGUES } from './football-data.parser';
import { SyncService } from './sync.service';

@ApiTags('Jobs & Weekly Sync')
@Controller('jobs')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post('sync')
  @ApiOperation({ summary: 'Trigger a manual match & odds sync into Supabase' })
  async triggerSync(@Body() dto: TriggerSyncDto) {
    const leagues = dto.leagues?.length ? dto.leagues : [...DEFAULT_LEAGUES];
    const seasons = dto.seasons?.length
      ? dto.seasons
      : [this.syncService.getScheduleInfo().target_season];

    this.syncService.validateLeagues(leagues);

    if (dto.background) {
      void this.syncService
        .syncLeagues({ leagues, seasons, triggerType: 'api_manual_async' })
        .catch(() => undefined);
      return {
        status: 'queued',
        leagues,
        seasons,
        message: 'Sync started in background. Check GET /jobs/history for status.',
      };
    }

    return this.syncService.syncLeagues({
      leagues,
      seasons,
      triggerType: 'api_manual',
    });
  }

  @Get('history')
  @ApiOperation({ summary: 'View weekly schedule config and recent sync job runs' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getHistory(@Query('limit', new ParseIntPipe({ optional: true })) limit?: number) {
    const safeLimit = Math.min(Math.max(limit ?? 20, 1), 100);
    return this.syncService.getHistory(safeLimit);
  }
}
