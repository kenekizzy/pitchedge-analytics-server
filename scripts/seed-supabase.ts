import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { DEFAULT_LEAGUES, DEFAULT_SEASONS } from '../src/sync/football-data.parser';
import { SyncService } from '../src/sync/sync.service';

/**
 * One-shot CLI script to backfill 5+ seasons (2021/22–2026/27 YTD) for all
 * Top 10 UEFA European leagues into Supabase.
 *
 * Usage:
 *   npm run seed:supabase
 *   SEASONS=2526,2627 LEAGUES=E0,SP1 npm run seed:supabase
 */
async function main() {
  process.env.DISABLE_SCHEDULER = 'true';
  const app = await NestFactory.createApplicationContext(AppModule);
  const syncService = app.get(SyncService);

  const leagues = process.env.LEAGUES
    ? process.env.LEAGUES.split(',').map((s) => s.trim()).filter(Boolean)
    : [...DEFAULT_LEAGUES];
  const seasons = process.env.SEASONS
    ? process.env.SEASONS.split(',').map((s) => s.trim()).filter(Boolean)
    : [...DEFAULT_SEASONS];

  console.log(`Seeding Supabase: ${leagues.length} leagues x ${seasons.length} seasons...`);
  const summary = await syncService.syncLeagues({
    leagues,
    seasons,
    triggerType: 'cli_seed',
  });

  console.log('Seed complete:', JSON.stringify(summary, null, 2));
  await app.close();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
