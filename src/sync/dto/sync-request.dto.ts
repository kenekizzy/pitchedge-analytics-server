import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class TriggerSyncDto {
  @ApiPropertyOptional({
    example: ['E0', 'E1', 'SP1'],
    description:
      'League codes to sync (defaults to all 17 domestic leagues: Top 10 + Big 5 Tier 2 + England Tiers 3–4)',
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
