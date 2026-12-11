import {
  Body,
  Controller,
  Get,
  Headers,
  ParseIntPipe,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { TriggerSyncDto } from './dto/sync-request.dto';
import { DEFAULT_LEAGUES } from './football-data.parser';
import { SyncService } from './sync.service';

@ApiTags('Jobs & Weekly Sync')
@Controller('jobs')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post('sync')
  @ApiOperation({ summary: 'Trigger a manual match & odds sync into Supabase' })
  @ApiHeader({
    name: 'x-sync-key',
    required: false,
    description: 'Required when SYNC_API_KEY env var is configured',
  })
  async triggerSync(
    @Body() dto: TriggerSyncDto,
    @Headers('x-sync-key') syncKey?: string,
  ) {
    const requiredKey = process.env.SYNC_API_KEY?.trim();
    if (requiredKey && syncKey !== requiredKey) {
      throw new UnauthorizedException('Invalid or missing x-sync-key header.');
    }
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
