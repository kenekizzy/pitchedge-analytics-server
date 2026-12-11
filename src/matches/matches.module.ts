import { Module } from '@nestjs/common';
import { SyncModule } from '../sync/sync.module';
import { MatchesController } from './matches.controller';
import { MatchesService } from './matches.service';

@Module({
  imports: [SyncModule],
  controllers: [MatchesController],
  providers: [MatchesService],
})
export class MatchesModule {}
