import { Module } from '@nestjs/common';
import { CoachesService } from './coaches.service';
import { FixturesController } from './fixtures.controller';
import { FixturesService } from './fixtures.service';
import { InjuriesService } from './injuries.service';

@Module({
  controllers: [FixturesController],
  providers: [FixturesService, InjuriesService, CoachesService],
  exports: [FixturesService, InjuriesService, CoachesService],
})
export class FixturesModule {}
