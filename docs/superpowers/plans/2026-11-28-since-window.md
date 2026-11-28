# "Since…" Stat Window Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A 5th window segment, "Since…", that scores stored NHL games from a picked date through yesterday.

**Architecture:** The custom window travels as one `StatWindow` value, `since:YYYY-MM-DD`, so every existing
`window` parameter (views, components, `fpgLabel`) keeps its signature. The URL keeps the agreed shape
(`?window=since&from=YYYY-MM-DD`); `toWindow` folds it into the value on the server, `windowQuery` unfolds it in the
web app. `windowGames` turns it into a start date, which `base()` in `server/views.ts` already filters on.

**Tech Stack:** TypeScript, Express, Postgres, React (Vite), `node --test`.

**Spec:** [docs/date-range-plan.md](../../date-range-plan.md); design: Figma frame "Since… · custom window".

## Global Constraints

- `server/logic.ts` stays import-free (the web app imports it). Pure NHL logic lives in `server/nhl-stats.ts`.
- Terse house style: small functions, one-line comments, `// shortcut: <limit>, <when to upgrade>` for known limits.
- Copy (exact): segment "Since…" / "Since Nov 25"; popover heading "FP/G since"; hint "Through yesterday.
  Earliest Oct 7, 2025." (date from data); buttons "Cancel" / "Apply"; column header "Since 11/25 FP/G";
  Waivers caption "Score = FP/G since Nov 25 × games left this week".
- Invalid input falls back to L30. Reload resets to L30. Streaming stays on L30; the Lineup venue line ignores the window.
- Run with `npm.cmd` in PowerShell; browser check on the `dev-alt` launch config (API 3012, web 5183).

## Review Focus

1. `from` today or later → L30 (a future date would silently give an empty window).
2. Malformed `from` (`2026-13-45`, `abc`, missing) with `window=since` → L30, no SQL error.
3. A date in last season → games from both seasons are counted (no season filter).
4. A player with no games since the date → `null`, shown as "—".
5. The popover closing without Apply (Cancel, Esc, click outside) leaves the current window unchanged.

Items 1–4 are pinned by tests in Task 1; item 5 by the browser check in Task 3.

---

### Task 1: Window parsing and games

**Files:**
- Modify: `server/nhl-stats.ts` (the "Stat windows" block)
- Test: `server/nhl-stats.test.ts`

**Interfaces:**
- Produces: `type StatWindow = 'l30' | 'l14' | 'l10' | 'last' | \`since:${string}\``;
  `toWindow(w: unknown, from?: unknown, today?: string): StatWindow`; `sinceOf(w: StatWindow): string | null`;
  `windowGames(w: Exclude<StatWindow, 'l30'>, today: string)` returning `{ from: string | null; season: number | null; limit: number | null }`.

- [ ] **Step 1: Write the failing tests**

```ts
test('since window: a valid past date, else L30', () => {
  assert.equal(toWindow('since', '2026-11-25', '2026-11-28'), 'since:2026-11-25');
  assert.equal(toWindow('since', '2026-11-27', '2026-11-28'), 'since:2026-11-27'); // yesterday is fine
  assert.equal(toWindow('since', '2026-11-28', '2026-11-28'), 'l30'); // today
  assert.equal(toWindow('since', '2026-12-01', '2026-11-28'), 'l30');
  assert.equal(toWindow('since', '2026-13-45', '2026-11-28'), 'l30');
  assert.equal(toWindow('since', 'abc', '2026-11-28'), 'l30');
  assert.equal(toWindow('since', undefined, '2026-11-28'), 'l30');
  assert.equal(toWindow('l14', '2026-11-25', '2026-11-28'), 'l14'); // from ignored
  assert.equal(sinceOf('since:2026-11-25'), '2026-11-25');
  assert.equal(sinceOf('l14'), null);
});

test('since window covers games from the date, across seasons', () => {
  assert.deepEqual(windowGames('since:2026-11-25', '2026-11-28'), { from: '2026-11-25', season: null, limit: null });
  assert.deepEqual(windowGames('since:2026-03-01', '2026-11-28'), { from: '2026-03-01', season: null, limit: null });
});
```

Review Focus 4 is already pinned by the existing `windowFpg([], weights) === null` test.

- [ ] **Step 2: Run `npm.cmd test`** — expected: the two new tests fail.

- [ ] **Step 3: Implement in `server/nhl-stats.ts`**

`toWindow` accepts `'since'` only with a `from` that matches `^\d{4}-\d{2}-\d{2}$`, round-trips through
`new Date(from + 'T12:00:00Z')` unchanged, and is `< today` (string compare). `WINDOWS` stays the four fixed
windows (it drives the plain-segment list). `windowGames` handles `since:` before the existing branches.

- [ ] **Step 4: Run `npm.cmd test` and `npm.cmd run typecheck`** — expected: all pass. Typecheck will flag
`toWindow` callers only if the new parameters were made required; keep them optional.

- [ ] **Step 5: Commit** `server/nhl-stats.ts server/nhl-stats.test.ts` — "Since window: parsing and games".

### Task 2: Server wiring

**Files:**
- Modify: `server/index.ts:39-41`, `server/views.ts` (`lastRefresh`)

**Interfaces:**
- Consumes: `toWindow(w, from, today)` from Task 1; `easternDate()` from `server/logic.ts`.
- Produces: `Status['lastRefresh'].nhlFrom: string | null` (first stored NHL game day, `YYYY-MM-DD`).

- [ ] **Step 1:** In `server/index.ts`, the three view routes call `toWindow(req.query.window, req.query.from, easternDate())`.
- [ ] **Step 2:** In `lastRefresh()`, select `min(game_date)` alongside `max(game_date)` (one query) and return it as `nhlFrom`.
- [ ] **Step 3: Verify** with the `dev-alt` server running:
  `/api/waivers?window=since&from=2026-11-25` returns rows whose `fpg` differs from `?window=l14`;
  `/api/waivers?window=since&from=2099-01-01` equals `?window=l30`; `/api/status` has `nhlFrom: "2025-10-07"`.
- [ ] **Step 4: Run `npm.cmd test` and `npm.cmd run typecheck`**, then commit — "Since window: API".

### Task 3: Selector, popover and labels

**Files:**
- Create: `web/SincePicker.tsx`
- Modify: `web/ui.tsx` (`fpgLabel`, new helpers), `web/App.tsx` (selector), `web/Lineup.tsx`, `web/Waivers.tsx`,
  `web/Matchup.tsx` (fetch URLs, Waivers caption), `web/styles.css` (popover)

**Interfaces:**
- Consumes: `StatWindow`, `sinceOf` (Task 1); `Status['lastRefresh'].nhlFrom` (Task 2); `addDays`, `easternDate` from `server/logic.ts`.
- Produces: `windowQuery(w: StatWindow): string` (`'window=l14'` or `'window=since&from=2026-11-25'`);
  `fpgLabel(w)` → `'Since 11/25 FP/G'` for a since window; `fpgPhrase(w)` → `'FP/G since Nov 25'` (since) or `fpgLabel(w)`;
  `SincePicker({ window, min, onApply }: { window: StatWindow; min: string | null; onApply: (w: StatWindow) => void })`.

- [ ] **Step 1:** `web/ui.tsx`: add `windowQuery`, `fpgPhrase`, extend `fpgLabel`. Lineup, Waivers and Matchup
  fetch with `?${windowQuery(window)}`; the Waivers caption uses `fpgPhrase(window)`.
- [ ] **Step 2:** `web/SincePicker.tsx`: a segment button labelled "Since…" or "Since Nov 25" (selected when the
  window is a since window) that toggles a popover anchored under it. The popover matches the Figma frame: heading
  "FP/G since", `<input type="date">` prefilled with the current since date or 14 days ago, `min` = `nhlFrom`,
  `max` = yesterday (`addDays(easternDate(), -1)`), the hint, Cancel and Apply. Apply calls `onApply('since:' + date)`
  and closes; Cancel, Esc and a click outside close without applying.
- [ ] **Step 3:** `web/App.tsx`: render `<SincePicker>` after the four fixed segments inside `.segments`.
- [ ] **Step 4:** `web/styles.css`: `.popover` (surface-raised, border-strong, radius lg, padding 16, gap 12, shadow
  `0 8px 24px rgb(0 0 0 / 0.4)`, absolute under the segment, right-aligned to it) and the date field (surface-sunken,
  border, radius md, `color-scheme: dark`).
- [ ] **Step 5: Browser check** (`dev-alt`): pick Nov 25 → segment reads "Since Nov 25", Waivers header
  "Since 11/25 FP/G", caption "Score = FP/G since Nov 25 × games left this week", Lineup and Matchup refetch.
  Open again, change the date, then Cancel / Esc / click outside → nothing changes (Review Focus 5).
  Click L14 → back to L14. Reload → L30. No console errors.
- [ ] **Step 6: Run `npm.cmd test` and `npm.cmd run typecheck`**, then commit — "Since window: selector and popover".

### Task 4: Docs

**Files:** `docs/spec.md` (Stat window entry), `README.md` ("How it works" window line and Later list),
`docs/nhl-plan.md`, `docs/date-range-plan.md` (tick Phases 2–3).

- [ ] **Step 1:** Add "Since…" to the window lists; remove "Date-range picker for custom windows" from the three roadmap lists.
- [ ] **Step 2:** Commit — "Since window: docs"; push the branch.
