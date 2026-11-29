# Personal Fantasy Hockey Dashboard: spec

Agreed 2026-11-04. A standalone, read-only advisor for one Yahoo fantasy hockey team, running on this PC.
Independent from Saucy Sports: it never touches that repo, database, Figma file or CLAUDE.md
(Hot Sauce design values were copied read-only).

## League
- Yahoo, **H2H points**, **daily lineups**.
- Skaters: G 5, A 3.5, PPP 1.25, SHP 1.25, SOG 0.5, HIT 0.35, BLK 0.65.
- Goalies: W 3, GA -1, SV 0.25, SHO 3.
- Weights are read from Yahoo league settings; this list is the test fixture.

## Views (v1)
- **Lineup**: date with prev/next day; roster grouped by slot (C, LW, RW, D, G, Bench, IR).
  Columns: player, pos, NHL team, tonight's opponent or "—", window FP/G, season FP/G.
  Under tonight's game, the player's FP/G at that venue (home/away), display only and independent of the
  window: this season's games there, topped up to 8 with last season's (labelled "incl. 25-26").
  Flags: red = starter with no game, green = bench player who plays.
- **Waivers**: position chips (All, C, LW, RW, D, G); sortable table.
  Columns: rank, player, pos, team, window FP/G, L7 hot/cold hint (always vs L30), games left this week,
  score (= window FP/G x games left), season FP/G.
- **Matchup**: you vs opponent: current points, games left, projected finish
  (current + games left x each starter's window FP/G); starters side by side with week points.
- Shared header: tabs, stat window selector, Refresh button, "last updated" time, and an amber badge with the
  latest NHL data date when the last Refresh couldn't fetch NHL stats.
- **Stat window** (added 2026-11-28, docs/nhl-plan.md): L30 (default, Yahoo) · L14 · L10 games · Last season ·
  Since… (a picked date through yesterday; docs/date-range-plan.md).
  The NHL windows score stored NHL games with the league's weights; unmatched players show "—".
- **Streaming Center** (added 2026-11-23, terms in CONTEXT.md): open starts per slot per day, a week plan of
  add/drop streams found by search during Refresh (kept unless a new plan is 2+ pts better), and a day view.
  Lineup gets a Streamer toggle per row. Projects from L30 FP/G, whatever the stat window.

## Data
- **Yahoo Fantasy API** (OAuth, `oob`: one-time code paste; client id/secret + refresh token in
  git-ignored `.env` and token file). League auto-detected (first 2026-27 NHL league; else set in `.env`).
  Source for roster, matchup, free agents, scoring weights, player stats/points (season, lastweek, lastmonth).
- **NHL API** (api-web.nhle.com): schedule (games per team per day) and standings (goals for/against per game).
- **NHL stats reports** (api.nhle.com/stats): per-game skater and goalie stats for this season and last,
  matched to Yahoo players in `player_map`.
- **DailyFaceoff** starting goalies, scraped by the `scraper` container (docs/adr/0001).
- **Postgres in Docker Compose** stores Yahoo snapshots + NHL schedule; refreshed by the Refresh button
  (no scheduler).
- One small data-source adapter interface: Yahoo now, Saucy Sports later.

## Code
- One repo, one package.json. `web/` = Vite + React + TS, plain CSS from Hot Sauce variables (dark only),
  Google Fonts (Barlow Condensed + Inter), plain `fetch` + one `useApi` hook.
  `server/` = Express + TS, `pg`, numbered SQL files in `db/migrations/`.
- Tests: `node --test` for scoring (our math vs Yahoo points), ranking, projection.

## Design
- Separate Figma file, Hot Sauce variables (dark), 1440-wide desktop frames:
  Lineup, Waivers, Matchup, States (not connected / refreshing / Postgres down).
- Figma is approved before coding and stays the source of truth for screens.

## Later
- Trades; injuries/news (Yahoo player status makes this cheap).
- NHL per-game stats (added 2026-11-28, docs/nhl-plan.md) now drive the header window selector (including the Since… custom window) and Lineup's
  venue FP/G. Roadmap on that data:
  - Back-to-back vs rested splits.
  - Home/away-weighted games left, waiver score and projection.
  - NHL as the main stats source for every window, if the NHL data proves reliable.

## Manual step
- Register a Yahoo developer app (Fantasy Sports read) — steps to be written in the README.
