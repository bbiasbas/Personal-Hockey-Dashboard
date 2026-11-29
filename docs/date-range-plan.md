# Custom stat window ("Since…"): plan

Agreed 2026-11-28. First item of the NHL roadmap ([nhl-plan.md](nhl-plan.md)); extends [spec.md](spec.md).

## Goal
Answer "how has he played since something changed" (a trade, a return from injury, a line change):
FP/G from a date you pick through yesterday, next to the fixed windows.

## Behaviour
- A 5th segment in the header's window selector: L30 · L14 · L10 games · Last season · **Since…**
- Clicking it opens a small popover under it with the browser's date field, prefilled to 14 days ago.
  Nothing changes until you confirm. Once set, the segment reads **"Since Nov 25"**.
- FP/G counts stored NHL games from that date through yesterday, scored with the league weights
  (`nhl_weights`), exactly like L14. It can cross into last season: the dates are taken literally.
- Drives what the other windows drive: the FP/G columns in Lineup, Waivers and Matchup, the waiver score
  and the Matchup projection.
- Labels: column headers "Since 11/25 FP/G"; Waivers caption "Score = FP/G since Nov 25 × games left".
- Unmatched players and players with no games since the date show "—".
- No small-sample warning (same as L10/L14). Resets to L30 on reload, like every window.
- Unchanged: the Streaming Center stays on L30, the Lineup venue line ignores the window, and the Waivers
  L7 hint still compares against L30.

## Rules
- URL: `?window=since&from=YYYY-MM-DD`. The server validates the date: invalid or after yesterday falls
  back to L30. An earlier date than the first stored game needs no clamp: it scores the same games, and the
  date field's min stops it in the UI.
- The date field's min is the first stored game date, its max is yesterday.
- Earliest data is the start of 2025-26; the backfill isn't extended.

## Code
- Pure logic next to `windowGames` / `toWindow` in `server/nhl-stats.ts` (window parsing, date
  validation, the label), with `node --test` cases in `server/nhl-stats.test.ts`.
- `base()` in `server/views.ts` takes the from-date; the window query gains no new shape (it already
  filters by a start date).
- UI: the segment and popover in `web/SincePicker.tsx`, placed in the selector in `web/App.tsx`; labels
  (`fpgLabel`, `fpgPhrase`) and `windowQuery` in `web/ui.tsx`.

## Phases
1. ✅ **Design:** Claude adds the Since… segment, its popover and the "Since Nov 25" state to the Figma file,
   in the "Phase 3–4 review: NHL windows" section. Approved before Phase 2. ✅ Approved 2026-11-28: frame
   "Since… · custom window"; popover headed "FP/G since" with the date field, "Through yesterday. Earliest
   Oct 7, 2025." and Cancel / Apply; `WindowSelector` now has the Since… segment.
2. ✅ **Build:** logic + tests, server, UI. Checked in the browser on the `dev-alt` config.
3. ✅ **Docs:** spec views, README "How it works", roadmap item ticked in nhl-plan.md, spec and README.
