# European Football Data & Odds Backend (NestJS + Supabase)

NestJS (TypeScript) + Supabase (PostgreSQL) backend for Top 10 UEFA European football match statistics, 41 derived betting market outcomes, normalized multi-source odds, team profiles, head-to-head stats, and an automated weekly sync job.

## Quick Setup (Windows / macOS / Linux)

### 1. Apply the Supabase Schema
Open your Supabase project's **SQL Editor** and run [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql).

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your Supabase credentials (`Project Settings -> API`):

```powershell
Copy-Item .env.example .env
```

```env
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here
PORT=3000
WEEKLY_SYNC_CRON=0 6 * * 1
CURRENT_SEASON=2627
DISABLE_SCHEDULER=false
```

### 3. Install Dependencies & Backfill 5+ Seasons
```powershell
npm install
npm run seed:supabase
```

### 4. Start the Backend
```powershell
npm run start:dev
```

Swagger API documentation will be available at `http://localhost:3000/docs`.

### 5. Start the Next.js Frontend
```powershell
npm run frontend:install
npm run frontend:dev
```

The Next.js dashboard runs at `http://localhost:3001` and proxies `/api/*` requests to `http://localhost:3000` (override with `BACKEND_URL` if needed).

## Endpoints
- `GET /health` — Service health, Supabase row counts, and next weekly cron run
- `GET /leagues` — Top 10 UEFA leagues with match counts and date coverage
- `GET /teams` — Team search (`league`, `season`, `q`)
- `GET /matches` — Filterable, paginated matches (`league`, `season`, `team`, `btts`, `over_2_5`, `min_corners`, `min_cards`, `has_red_card`, `sort_by`, `sort_dir`, `limit`, `offset`)
- `GET /matches/:matchId` — Full match stats, derived market outcomes, and all odds
- `GET /matches/:matchId/odds` — Match odds filtered by `market`, `timing`, `bookmaker`, `source`, `period`
- `GET /teams/:teamName/stats` — Team betting profile (`league`, `season`, `venue`, `last_n`)
- `GET /h2h` — Head-to-head summary & meetings (`team_a`, `team_b`, `limit`)
- `GET /markets/summary` — Aggregate market hit rates grouped by `league` or `season`
- `GET /fixtures/upcoming` — Upcoming UCL, UEL, UECL & Top 10 UEFA fixtures from ESPN with resolved canonical DB team names (`league`, `days`, `include_live`, `fresh`)
- `GET /predictions` — Real-time probabilities across 7 market families (1X2, Double Chance, Goals O/U 0.5–4.5, BTTS, 1H O/U 0.5–2.5, Bookings O/U 2.5–5.5, Corners O/U 6.5–11.5) with injuries, coaches H2H, and rivalry factors
- `GET /predictions/daily-top` — Daily Top 10 most probable markets grouped by matchday across UEFA & Top 10 leagues (`days`, `limit`, `mode`, `market`, `fresh`)
- `POST /jobs/sync` — Trigger a manual sync (`leagues`, `seasons`, `background`)
- `GET /jobs/history` — Weekly schedule & recent `sync_runs` audit log

## Tests
```powershell
npm run build
npm test
```
