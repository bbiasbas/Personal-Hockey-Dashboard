# NHL per-game stats: plan

Agreed 2026-11-28. Extends [spec.md](spec.md); the NHL API is still unofficial and undocumented.

## Goal
Yahoo stays the main source. NHL per-game stats add real games played, extra windows and splits.
The Matchup score is always Yahoo's.

## Data
- **Source:** the NHL stats reports (`api.nhle.com/stats/rest/en/` `skater/summary`, `skater/realtime`,
  `goalie/summary`), fetched as per-game rows by date range. Fallback if Phase 1 shows they don't work:
  boxscores (hits, blocks) plus player game logs (PPP, SHP).
- **What's stored:** every NHL player's games for **this season and last season**, keyed by NHL player ID,
  with the team they played for in each game.
- **Backfill:** a separate `npm run nhl:backfill` command, run once after setup. Refresh only fetches new
  games, and warns if the backfill hasn't run.
- **Scoring:** NHL rows are scored with `fantasyPoints()` and this season's league weights. Yahoo stat
  display names map to NHL fields through a fixed table (`G → goals`, `PPP → ppPoints`, …). Any weighted
  stat without a mapping produces a refresh warning and counts as 0.

## Player matching
- `player_map(yahoo_key, nhl_id, source: auto|manual)`. Automatic matching uses normalized name (accents
  removed, lowercase) + team + position group (F/D/G), using the identities in the stats rows, with the
  player search endpoint as a fallback for misses.
- Manual rows (added with SQL) override automatic ones. Unmatched or ambiguous players show up in the
  refresh warnings and get no NHL data.
- **Cross-check:** for your roster only, refresh warns when NHL-scored season points differ from Yahoo's
  by more than a set amount (e.g. 1.0 FP or 2%). A persistent gap usually means a wrong match.

## Refresh behaviour
- NHL stats failing is a warning, not an error. Yahoo data still saves, and NHL-based columns show the last
  good data with its date.
- The NHL schedule fetch stays a hard failure, because games left depends on it.

## Logic and views
- `fpg()` uses NHL games played for matched players. The team-games fallback stays only for unmatched ones.
- Window selector in the shared header: **L30** (default, Yahoo) · **L14** · **L10 games** · **Last season**.
  It drives the FP/G columns, the waiver score and the Matchup projection in all three views.
- L10 can reach back into last season. The home/away split adds last season's games when this season has
  fewer than ~8 at that venue, and is labelled when it does (e.g. "incl. 25-26"). L14 is date-based and
  never crosses seasons.
- Lineup shows the player's FP/G for tonight's venue (home/away), for display only.

## Design
Claude updates the Figma file (header selector, Lineup home/away cell, stale-NHL-data state); approved
before Phase 3. ✅ Approved 2026-11-28: `Segment` + `WindowSelector` components, selector in `AppHeader`,
review frames in the "Phase 3–4 review: NHL windows" section.

## Phases
1. ✅ **Probe:** `npm run nhl:probe` on your PC saves sample responses from each endpoint as test fixtures and
   confirms field names and per-game rows. Go/no-go point for the stats-report approach.
2. ✅ **Backend:** schema, fetch code, backfill command, matching, stat mapping, roster cross-check, NHL games
   played in `fpg()`. No UI changes.
3. ✅ **Window selector** across the three views, plus the stale-NHL-data badge.
4. ✅ **Home/away display** on Lineup.
5. ✅ **Roadmap** in spec and README (below).

## Phase 1 result (2026-11-28): go
Probe run on the PC; responses are in `server/fixtures/nhl/`.
- Per-game rows confirmed (`isAggregate=false&isGame=true`), for this season and last.
- `skater/summary`: `playerId, gameId, gameDate, skaterFullName, teamAbbrev, positionCode (C/L/R/D),
  homeRoad (H/R), opponentTeamAbbrev, goals, assists, ppPoints, shPoints, shots`.
- `skater/realtime`: `playerId, gameId, hits, blockedShots`. Join to summary on `playerId + gameId`.
- `goalie/summary`: `playerId, gameId, gameDate, goalieFullName, teamAbbrev, homeRoad, opponentTeamAbbrev,
  wins, goalsAgainst, saves, shutouts, gamesStarted` (no `positionCode`; every row is a goalie).
- **Max 100 rows per request**, even with `limit=-1`. Page with `start` until `total` is reached.
  `start`/`limit` paging works; a stable `sort` is untested.
- Two seasons is roughly 2,000 requests, so the backfill takes minutes; keep it a separate command.
- Player search (`search.d3.nhle.com`) returns only active players, and only one "Aho": a fallback, not a tiebreaker.

## Tests
`node --test` against the probe fixtures: parsing, matching (both Sebastian Ahos, both Elias Petterssons),
stat mapping, the windows and the season fallback.

## Roadmap (after v1)
- ✅ Date-range picker for custom windows: the Since… window ([date-range-plan.md](date-range-plan.md)).
- Back-to-back vs rested splits.
- Home/away-weighted games left, waiver score and projection.
- NHL as the main stats source for every window, if v1 proves reliable.
