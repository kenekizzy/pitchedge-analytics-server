import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { SupabaseService } from '../supabase/supabase.service';
import {
  buildNaturalKey,
  DEFAULT_LEAGUES,
  LEAGUE_CATALOG_METADATA,
  MatchMarketRow,
  MatchOddsRow,
  parseFootballDataCsv,
} from './football-data.parser';

export const WEEKLY_JOB_NAME = 'weekly_top10_europe_sync';

export interface SyncRunSummary {
  run_id: number | null;
  status: string;
  trigger_type: string;
  leagues: string[];
  seasons: string[];
  matches_synced: number;
  odds_synced: number;
  elapsed_sec: number;
  errors: string[];
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

@Injectable()
export class SyncService implements OnModuleInit {
  private readonly logger = new Logger(SyncService.name);
  private isSyncing = false;
  private readonly cronExpr: string;
  private readonly currentSeason: string;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly config: ConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {
    this.cronExpr = this.config.get<string>('WEEKLY_SYNC_CRON') || '0 6 * * 1';
    this.currentSeason = this.config.get<string>('CURRENT_SEASON') || '2627';
  }

  onModuleInit(): void {
    const disabled =
      (this.config.get<string>('DISABLE_SCHEDULER') || 'false').toLowerCase() === 'true';
    if (disabled) {
      this.logger.log('Weekly scheduler disabled via DISABLE_SCHEDULER=true');
      return;
    }

    const job = new CronJob(
      this.cronExpr,
      () => {
        void this.runWeeklyScheduledSync();
      },
      null,
      true,
      'UTC',
    );

    this.schedulerRegistry.addCronJob(WEEKLY_JOB_NAME, job);
    this.logger.log(
      `Weekly sync cron registered (${this.cronExpr} UTC). Next run: ${job.nextDate().toISO()}`,
    );
  }

  getScheduleInfo() {
    let running = false;
    let nextRunUtc: string | null = null;

    try {
      const job = this.schedulerRegistry.getCronJob(WEEKLY_JOB_NAME);
      running = Boolean(job.isActive);
      nextRunUtc = job.nextDate()?.toISO() ?? null;
    } catch {
      running = false;
    }

    return {
      scheduler_running: running,
      job_name: WEEKLY_JOB_NAME,
      cron: `${this.cronExpr} UTC`,
      target_season: this.currentSeason,
      sync_in_progress: this.isSyncing,
      next_run_utc: nextRunUtc,
    };
  }

  async runWeeklyScheduledSync(): Promise<void> {
    if (!this.supabase.isConfigured()) {
      this.logger.warn('Skipping weekly sync: Supabase credentials are not configured.');
      return;
    }
    this.logger.log(
      `Running scheduled weekly sync for season ${this.currentSeason} (${DEFAULT_LEAGUES.length} leagues)...`,
    );
    try {
      const res = await this.syncLeagues({
        leagues: [...DEFAULT_LEAGUES],
        seasons: [this.currentSeason],
        triggerType: 'weekly_schedule',
      });
      this.logger.log(
        `Weekly sync #${res.run_id} finished (${res.status}): ${res.matches_synced} matches, ${res.odds_synced} odds in ${res.elapsed_sec}s`,
      );
    } catch (err) {
      this.logger.error('Weekly scheduled sync failed', err instanceof Error ? err.stack : err);
    }
  }

  validateLeagues(leagues: string[]): void {
    const valid = new Set<string>(DEFAULT_LEAGUES);
    const invalid = leagues.filter((lg) => !valid.has(lg));
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Unknown league code(s): ${invalid.join(', ')}. Valid: ${DEFAULT_LEAGUES.join(', ')}`,
      );
    }
  }

  async fetchCsv(season: string, leagueCode: string): Promise<string> {
    const url = `https://www.football-data.co.uk/mmz4281/${season}/${leagueCode}.csv`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NestFootballSync/1.0)' },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} fetching ${url}`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    // Decode UTF-8 cleanly; fall back to latin1 if invalid UTF-8 replacement chars appear
    const utf8 = buf.toString('utf8');
    return utf8.includes('\uFFFD') ? buf.toString('latin1') : utf8;
  }

  async syncLeagues(options: {
    leagues?: string[];
    seasons?: string[];
    triggerType?: string;
  }): Promise<SyncRunSummary> {
    const leagues = options.leagues?.length ? options.leagues : [...DEFAULT_LEAGUES];
    const seasons = options.seasons?.length ? options.seasons : [this.currentSeason];
    const triggerType = options.triggerType || 'api_manual';

    this.validateLeagues(leagues);

    if (this.isSyncing) {
      throw new ConflictException('A sync job is already running. Try again shortly.');
    }

    this.isSyncing = true;
    const client = this.supabase.getClient();
    const t0 = Date.now();
    let runId: number | null = null;
    let totalMatches = 0;
    let totalOdds = 0;
    const errors: string[] = [];

    try {
      // Ensure requested leagues exist in `public.leagues` before inserting matches (prevents FK errors for newly added sub-leagues)
      const leagueRowsToEnsure = leagues
        .filter((code) => Boolean(LEAGUE_CATALOG_METADATA[code]))
        .map((code) => ({
          league_code: code,
          ...LEAGUE_CATALOG_METADATA[code],
        }));
      if (leagueRowsToEnsure.length > 0) {
        const { error: lgErr } = await client
          .from('leagues')
          .upsert(leagueRowsToEnsure, { onConflict: 'league_code' });
        if (lgErr) {
          this.logger.warn(`Failed ensuring leagues catalog rows: ${lgErr.message}`);
        }
      }

      const { data: runRow, error: runErr } = await client
        .from('sync_runs')
        .insert({
          trigger_type: triggerType,
          leagues,
          seasons,
          status: 'running',
        })
        .select('run_id')
        .single();

      if (runErr) throw new Error(`Failed creating sync_runs row: ${runErr.message}`);
      runId = runRow.run_id as number;

      for (const leagueCode of leagues) {
        for (const season of seasons) {
          let csvText: string;
          try {
            csvText = await this.fetchCsv(season, leagueCode);
          } catch (err) {
            const msg = `${leagueCode} ${season}: ${err instanceof Error ? err.message : String(err)}`;
            errors.push(msg);
            this.logger.warn(msg);
            continue;
          }

          const bundles = parseFootballDataCsv(csvText, leagueCode, season);
          if (bundles.length === 0) continue;

          // 1. Batch upsert matches and retrieve generated match_ids
          const keyToMatchId = new Map<string, number>();
          for (const batch of chunkArray(bundles, 400)) {
            const { data: upserted, error: mErr } = await client
              .from('matches')
              .upsert(
                batch.map((b) => b.match),
                { onConflict: 'league_code,season,match_date,home_team,away_team' },
              )
              .select('match_id,league_code,season,match_date,home_team,away_team');

            if (mErr) throw new Error(`Match upsert failed (${leagueCode} ${season}): ${mErr.message}`);

            for (const row of upserted || []) {
              const key = buildNaturalKey(
                row.league_code,
                row.season,
                row.match_date,
                row.home_team,
                row.away_team,
              );
              keyToMatchId.set(key, row.match_id as number);
            }
          }

          // 2. Attach match_id to derived markets & normalized odds
          const marketRows: MatchMarketRow[] = [];
          const oddsRows: MatchOddsRow[] = [];

          for (const b of bundles) {
            const matchId = keyToMatchId.get(b.naturalKey);
            if (!matchId) continue;
            totalMatches += 1;
            marketRows.push({ ...b.markets, match_id: matchId });
            for (const o of b.odds) {
              oddsRows.push({ ...o, match_id: matchId });
            }
          }

          // 3. Batch upsert match_markets
          for (const batch of chunkArray(marketRows, 400)) {
            const { error: mkErr } = await client
              .from('match_markets')
              .upsert(batch, { onConflict: 'match_id' });
            if (mkErr) {
              throw new Error(`Markets upsert failed (${leagueCode} ${season}): ${mkErr.message}`);
            }
          }

          // 4. Batch upsert match_odds
          for (const batch of chunkArray(oddsRows, 1000)) {
            const { error: oErr } = await client
              .from('match_odds')
              .upsert(batch, {
                onConflict: 'match_id,source,bookmaker,market,period,timing,line,outcome',
              });
            if (oErr) {
              throw new Error(`Odds upsert failed (${leagueCode} ${season}): ${oErr.message}`);
            }
          }
          totalOdds += oddsRows.length;
        }
      }

      const elapsedSec = Number(((Date.now() - t0) / 1000).toFixed(2));
      const status = errors.length > 0 ? 'completed_with_warnings' : 'completed';

      await client
        .from('sync_runs')
        .update({
          status,
          matches_synced: totalMatches,
          odds_synced: totalOdds,
          elapsed_sec: elapsedSec,
          error: errors.length ? errors.join('; ') : null,
          finished_at: new Date().toISOString(),
        })
        .eq('run_id', runId);

      return {
        run_id: runId,
        status,
        trigger_type: triggerType,
        leagues,
        seasons,
        matches_synced: totalMatches,
        odds_synced: totalOdds,
        elapsed_sec: elapsedSec,
        errors,
      };
    } catch (err) {
      const elapsedSec = Number(((Date.now() - t0) / 1000).toFixed(2));
      if (runId !== null) {
        await client
          .from('sync_runs')
          .update({
            status: 'failed',
            matches_synced: totalMatches,
            odds_synced: totalOdds,
            elapsed_sec: elapsedSec,
            error: err instanceof Error ? err.message : String(err),
            finished_at: new Date().toISOString(),
          })
          .eq('run_id', runId);
      }
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  async getHistory(limit = 20) {
    const client = this.supabase.getClient();
    const { data, error } = await client
      .from('sync_runs')
      .select('*')
      .order('run_id', { ascending: false })
      .limit(limit);

    if (error) throw new Error(error.message);

    return {
      weekly_schedule: this.getScheduleInfo(),
      runs: data || [],
    };
  }
}
