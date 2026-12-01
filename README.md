# Personal Fantasy Hockey Dashboard

A read-only advisor for my Yahoo fantasy hockey team (H2H points, daily lineups), running on my PC or Mac.
Four views: **Lineup** (who plays today), **Waivers** (best free agents for this week), **Matchup**
(score, games left, projected finish) and **Streaming** (a week plan of add/drop streams, plus a day view).
Spec: [docs/spec.md](docs/spec.md). Terms: [CONTEXT.md](CONTEXT.md).
Design: [Figma](https://www.figma.com/design/je5SD3ZTgiAwv4CjZUQJTb).

## First-time setup

1. Install [Node 22+](https://nodejs.org) and [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. `npm install`
3. Copy `.env.example` to `.env`.
4. **Register a Yahoo app** (free, once):
   - Go to <https://developer.yahoo.com/apps/create/> and sign in with the Yahoo account that owns your team.
   - Application Name: anything, e.g. "Personal Hockey Dashboard". Application Type: **Installed Application**.
   - Redirect URI: `oob`. (If Yahoo won't accept `oob`, use `https://localhost:8080`, and set
     `YAHOO_REDIRECT_URI=https://localhost:8080` in `.env`.)
   - API Permissions: **Fantasy Sports → Read**.
   - OAuth Client Type: **Confidential Client** (only those get a Client Secret).
   - Create it, then copy the **Client ID** and **Client Secret** into `.env`.
   - **Get the app approved.** Since mid-2026 Yahoo refuses every Fantasy request (403 "This application is
     not authorized to perform this action") until it approves the app, even though sign-in works.
     Apply at <https://sports.yahoo.com/developer/access/>, sign the DocuSign agreement, then confirm the
     Client ID at <https://sports.yahoo.com/developer/application-confirmation/>. Reportedly takes 2–4 weeks.
     After approval, run `npm run yahoo:auth` again.
5. Start Docker Desktop, then start the database and the goalie scraper: `npm run db:up`
   (the first run builds the scraper image, which takes a few minutes).
   To keep the data on another drive, move Docker Desktop's disk image there:
   Settings → Resources → Disk image location.
6. Connect Yahoo: `npm run yahoo:auth`. Open the link it prints, click Agree, and paste the code back.
   (With an https redirect, paste the whole address you land on; the page itself won't load, that's fine.)
   The token is saved in `.yahoo-token.json` (git-ignored) and renews itself.
7. Load NHL per-game stats for last season and this one: `npm run nhl:backfill`. It takes several minutes
   (about 2,000 small requests). If it stops partway, run it again and it resumes. After that, Refresh only
   fetches new games, and it warns until the backfill has finished once.

## Setting up on a Mac

Everything runs on macOS too. Do this in Terminal.

1. Install [Node 22+](https://nodejs.org) (or `brew install node`) and
   [Docker Desktop for Mac](https://www.docker.com/products/docker-desktop/). Pick the **Apple Silicon**
   download if your Mac has an M-series chip ( → About This Mac).
2. Get the code and install:
   ```bash
   git clone https://github.com/bbiasbas/Personal-Hockey-Dashboard.git
   cd Personal-Hockey-Dashboard
   npm install
   ```
3. Copy your `.env` from the PC into this folder (it's git-ignored, so the clone doesn't include it).
   Use the same Yahoo Client ID and Secret. Approval belongs to the Yahoo app, not the computer, so you
   don't need to apply again.
4. Start Docker Desktop, then `npm run db:up` (starts the database and the goalie scraper; the first run
   builds the scraper image, which takes a few minutes).
5. Run `npm run yahoo:auth` on the Mac. Signing in again is better than copying `.yahoo-token.json`,
   because two computers renewing the same token can lock each other out.
6. `npm run nhl:backfill` to load NHL per-game stats (several minutes; rerun it if it stops partway).
7. `npm run dev`, then open <http://localhost:5173> and press **Refresh**.

The Mac gets its own database, so its history starts empty. The tables are created the first time
the server starts.

**No Docker?** Use Homebrew's Postgres instead and skip `npm run db:up`. Without the scraper container,
Refresh warns that starting goalies are unavailable and the Streaming Center counts goalie starts as
projected only.

```bash
brew install postgresql@17
brew services start postgresql@17
"$(brew --prefix postgresql@17)/bin/psql" postgres -c "create role hockey login password 'hockey'"
"$(brew --prefix postgresql@17)/bin/createdb" -O hockey hockey
```

The `DATABASE_URL` in `.env.example` works with this as is.

## Every day

Double-click **Start Hockey** (`Start Hockey.cmd` on Windows, `Start Hockey.command` on Mac; make a desktop
shortcut or alias to it once). It offers any new commits on `main` and installs them if you say yes (only when
you're on a clean, pushed `main`), starts Docker Desktop and the containers, builds the web app, serves it on
<http://localhost:3000> and opens your browser. Press **Refresh**: data is only as fresh as your last Refresh.
Close the window (or Ctrl+C) to stop; that also stops the containers. Plan: [docs/launcher-plan.md](docs/launcher-plan.md).

For development, `npm run dev` instead (live reload on <http://localhost:5173>); both can run at once.

## How it works

- `server/` is an Express API (port 3001). Refresh pulls Yahoo (roster for each day of the matchup week,
  opponent's roster, 100 available players, season / last 30 days / last 7 days / this week's points)
  the NHL schedule and standings, and DailyFaceoff's starting goalies (today and tomorrow), stores it in
  Postgres (`db/migrations/`), then plans the week's streams (`server/streaming.ts`). The search runs for `PLAN_SEARCH_SECONDS`
  in `.env` (default 25, capped at 900 = 15 minutes), so Refresh takes about that much longer.
- `scraper/` is a small Python service (Scrapling, port 3002) that reads DailyFaceoff; see
  [docs/adr/0001](docs/adr/0001-python-scrapling-container-for-goalie-starts.md). If it fails, Refresh still
  works and goalie starts show as projected only.
- Streamer slots: mark players on the Lineup tab; anyone you added this matchup week counts automatically.
  The Streaming Center projects from L30 FP/G, whatever the header window.
- NHL per-game stats (`server/nhl-stats.ts`, `server/nhl-sync.ts`) come from the NHL stats reports, 100 rows
  per request, into `nhl_player_games`. Refresh fetches from two days before the latest stored game through
  yesterday (to pick up stat corrections). If that fails, it's a warning and Yahoo data still saves.
- Yahoo players are matched to NHL players by name (accents and punctuation removed), team and position
  group (F/D/G); traded players by name + group; the NHL player search as a last resort. Matches live in
  `player_map`. To fix a wrong or missing match, add a manual row, which Refresh never overwrites:
  `insert into player_map values ('465.p.1234', 8478427, 'manual') on conflict (yahoo_key) do update set nhl_id = excluded.nhl_id, source = 'manual';`
- FP/G uses real NHL games played for matched players; unmatched ones fall back to their team's games.
- The header's window selector (L30 · L14 · L10 games · Last season · Since…) drives the FP/G column, the waiver score
  and the Matchup projection. L30 is Yahoo's; the others score stored NHL games with the league's weights
  (`nhl_weights`, saved on each refresh) and show "—" for unmatched players. If the last refresh couldn't
  fetch NHL stats, an amber badge in the header shows the date of the latest NHL data. "Since…" opens a
  date picker: FP/G from that date through yesterday (back to Oct 2025), sent as `?window=since&from=YYYY-MM-DD`.
- Lineup shows each player's FP/G at tonight's venue (home or away) under the game, whatever the window:
  this season's games there, topped up to 8 with last season's latest there (labelled "incl. 25-26").
- `API_PORT` / `WEB_PORT` (defaults 3001 / 5173) let a second checkout's `npm run dev` run alongside.
- `server/source.ts` is the one seam to the fantasy platform; `server/yahoo/` implements it.
  When the league moves to Saucy Sports, add a second implementation.
- `server/logic.ts` holds the math (FP/G, games left, waiver score, projection, flags); `npm test` covers it.
- `web/` is the React app (Vite), styled with the Hot Sauce colors in `web/styles.css`.
- Each refresh keeps its player points in `player_stats` (history), and records warnings, e.g. when our
  points math disagrees with Yahoo's, a Yahoo team abbreviation doesn't match the NHL's, a player has no NHL
  match, or a roster player's NHL-scored season points differ from Yahoo's by more than 1.0 FP and 2%.

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | The launcher (what Start Hockey runs): update, Docker, build, serve on port 3000 |
| `npm run build` | Build the web app to `web/dist` |
| `npm run dev` | API + web app with live reload |
| `npm run db:up` | Start Postgres and the goalie scraper in Docker |
| `npm run yahoo:auth` | One-time Yahoo sign-in |
| `npm run nhl:backfill` | Load NHL per-game stats for last season and this one (resumes if interrupted) |
| `npm run nhl:probe` | Check the NHL stats endpoints and save test fixtures ([plan](docs/nhl-plan.md), phase 1) |
| `npm test` | Unit tests |
| `npm run typecheck` | TypeScript check |

## Later

Trades and injuries/news (Yahoo already sends player status). NHL per-game stats now drive the L14 / L10 /
Last season / Since… windows and the Lineup venue line ([plan](docs/nhl-plan.md)); next on that data:

- Back-to-back vs rested splits.
- Home/away-weighted games left, waiver score and projection (the venue split is display-only for now).
- NHL as the main stats source for every window, if the NHL data proves reliable.
