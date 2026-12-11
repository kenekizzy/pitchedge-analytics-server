import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class TriggerSyncDto {
  @ApiPropertyOptional({
    example: ['E0', 'SP1'],
    description: 'League codes to sync (defaults to all 10 UEFA leagues)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  leagues?: string[];

  @ApiPropertyOptional({
    example: ['2627'],
    description: 'Season codes to sync (defaults to CURRENT_SEASON)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  seasons?: string[];

  @ApiPropertyOptional({
    default: false,
    description: 'Run asynchronously in the background and return immediately',
  })
  @IsOptional()
  @IsBoolean()
  background?: boolean;
}
