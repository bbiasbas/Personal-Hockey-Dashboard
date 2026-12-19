// NHL per-game stats (docs/nhl-plan.md): fetch, parse, stat mapping and player matching.
// Everything except getJson is pure, so the tests run against server/fixtures/nhl/.
import { addDays, fantasyPoints, seasonStart, toNhlTeam } from './logic.ts';

export const SKATER_STATS = ['goals', 'assists', 'ppPoints', 'shPoints', 'shots', 'hits', 'blockedShots'] as const;
export const GOALIE_STATS = ['wins', 'goalsAgainst', 'saves', 'shutouts'] as const;
export const NHL_STATS = [...SKATER_STATS, ...GOALIE_STATS];
export type NhlStat = (typeof NHL_STATS)[number];
export type Group = 'F' | 'D' | 'G';
export type NhlGame = { playerId: number; gameId: number; date: string; season: number; name: string; team: string; opponent: string; home: boolean; group: Group; stats: Record<NhlStat, number> };
export type Identity = { id: number; name: string; team: string; group: Group };

// DB column for a stat: ppPoints -> pp_points.
export const column = (s: NhlStat) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
// NHL season id for a day, e.g. 2026-11-28 -> 20262027.
export const seasonId = (day: string) => {
  const y = Number(seasonStart(day).slice(0, 4));
  return y * 10000 + y + 1;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Get = (url: string) => Promise<any>;
export const getJson: Get = async (url) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`NHL stats ${res.status} for ${url}`);
      return await res.json();
    } catch (e) {
      if (attempt >= 3) throw e;
      await sleep(2000 * attempt);
    }
  }
};

const PAGE = 100; // the API caps every request at 100 rows, even with limit=-1
const SORT = encodeURIComponent(JSON.stringify([{ property: 'gameId', direction: 'ASC' }, { property: 'playerId', direction: 'ASC' }]));
const keyOf = (r: { playerId: number; gameId: number }) => `${r.playerId}:${r.gameId}`;

// Every per-game row of one report (skater/summary, skater/realtime, goalie/summary) between two Eastern days.
// Pages by rows received until total; warns if the pages don't add up to total unique (player, game) rows.
export async function fetchReport(path: string, from: string, to: string, get: Get = getJson, delayMs = 0) {
  // The API rejects clauses out of canonical order (400 CANONICAL_ORDER): <= before >=, then gameTypeId.
  const exp = encodeURIComponent(`gameDate<="${to} 23:59:59" and gameDate>="${from}" and gameTypeId=2`);
  const rows: any[] = [];
  let total = 0;
  do {
    if (delayMs) await sleep(delayMs);
    const body = await get(`https://api.nhle.com/stats/rest/en/${path}?isAggregate=false&isGame=true&start=${rows.length}&limit=${PAGE}&sort=${SORT}&cayenneExp=${exp}`);
    total = body.total ?? 0;
    if (!body.data?.length) break;
    rows.push(...body.data);
  } while (rows.length < total);
  const unique = new Set(rows.map(keyOf)).size;
  const warnings = unique === total && rows.length === total ? [] : [`NHL ${path} ${from}..${to}: ${unique} unique rows of ${total} (${rows.length - unique} duplicates); stored what arrived`];
  return { rows, warnings };
}

export const nhlGroup = (positionCode: string): Group => (positionCode === 'G' ? 'G' : positionCode === 'D' ? 'D' : 'F');

function game(r: any, name: string, group: Group, stats: Partial<Record<NhlStat, number | null>>): NhlGame {
  return {
    playerId: r.playerId,
    gameId: r.gameId,
    date: r.gameDate.slice(0, 10),
    season: Math.floor(r.gameId / 1e6) * 10001 + 1, // gameId starts with the season's first year: 2026020409 -> 20262027
    name,
    team: r.teamAbbrev,
    opponent: r.opponentTeamAbbrev,
    home: r.homeRoad === 'H',
    group,
    stats: Object.fromEntries(NHL_STATS.map((s) => [s, stats[s] ?? 0])) as Record<NhlStat, number>,
  };
}

// Joins skater summary + realtime on (playerId, gameId) and adds the goalie rows. Duplicates collapse.
export function parseGames(summary: any[], realtime: any[], goalies: any[]) {
  const warnings: string[] = [];
  const rt = new Map(realtime.map((r) => [keyOf(r), r]));
  const games = new Map<string, NhlGame>();
  let noRealtime = 0;
  for (const s of summary) {
    const r = rt.get(keyOf(s));
    if (!r) noRealtime++;
    games.set(keyOf(s), game(s, s.skaterFullName, nhlGroup(s.positionCode), { goals: s.goals, assists: s.assists, ppPoints: s.ppPoints, shPoints: s.shPoints, shots: s.shots, hits: r?.hits, blockedShots: r?.blockedShots }));
  }
  const noSummary = realtime.filter((r) => !games.has(keyOf(r))).length;
  if (noRealtime) warnings.push(`NHL: ${noRealtime} skater games without realtime stats (hits/blocks stored as 0)`);
  if (noSummary) warnings.push(`NHL: ${noSummary} realtime rows without a summary row (skipped)`);
  for (const g of goalies) games.set(keyOf(g), game(g, g.goalieFullName, 'G', { wins: g.wins, goalsAgainst: g.goalsAgainst, saves: g.saves, shutouts: g.shutouts }));
  return { games: [...games.values()], warnings };
}

const YAHOO_STATS: Record<string, NhlStat> = { G: 'goals', A: 'assists', PPP: 'ppPoints', SHP: 'shPoints', SOG: 'shots', HIT: 'hits', BLK: 'blockedShots', W: 'wins', GA: 'goalsAgainst', SV: 'saves', SHO: 'shutouts' };

// Yahoo weights (by stat id) -> weights by NHL stat, matched on Yahoo's display name.
// Skater stats only exist on skater rows and goalie stats on goalie rows, so one name used by two ids
// (skater vs goalie) is fine as long as the weights agree.
export function nhlWeights(statNames: Record<string, string>, weights: Record<string, number>) {
  const out: Partial<Record<NhlStat, number>> = {};
  const warnings: string[] = [];
  for (const [id, w] of Object.entries(weights)) {
    if (!w) continue;
    const name = statNames[id] ?? `id ${id}`;
    const stat = YAHOO_STATS[name];
    if (!stat) warnings.push(`Yahoo stat ${name} (weight ${w}) has no NHL mapping; NHL scoring counts it as 0`);
    else if (out[stat] !== undefined && out[stat] !== w) warnings.push(`Yahoo stat ${name} has two ids with different weights (${out[stat]}, ${w}); NHL scoring uses ${out[stat]}`);
    else out[stat] = w;
  }
  return { weights: out as Record<string, number>, warnings };
}

export const nhlPoints = (games: { stats: Record<NhlStat, number> }[], weights: Record<string, number>) =>
  Math.round(games.reduce((sum, g) => sum + fantasyPoints(g.stats, weights), 0) * 100) / 100;

// Stat windows (docs/nhl-plan.md). l30 is Yahoo's; the others come from stored NHL games before today.
// A custom window is "since:YYYY-MM-DD" (docs/date-range-plan.md).
export const WINDOWS = ['l30', 'l14', 'l10', 'last'] as const;
export type StatWindow = (typeof WINDOWS)[number] | `since:${string}`;
const isDay = (d: unknown): d is string => {
  const t = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : null;
  return !!t && !isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d; // rejects 2026-02-30 too
};
// Query values -> window. "since" needs a real date before today; anything else invalid is L30.
export function toWindow(w: unknown, from?: unknown, today?: string): StatWindow {
  if (w === 'since') return isDay(from) && today && from < today ? `since:${from}` : 'l30';
  return WINDOWS.includes(w as (typeof WINDOWS)[number]) ? (w as StatWindow) : 'l30';
}
export const sinceOf = (w: StatWindow) => (w.startsWith('since:') ? w.slice(6) : null);

// Which NHL games a window covers: L14 is date-based within this season, L10 is the last 10 games
// (can reach into last season), Last season is all of last season's games, Since is every game from the date.
export function windowGames(w: Exclude<StatWindow, 'l30'>, today: string): { from: string | null; season: number | null; limit: number | null } {
  const since = sinceOf(w);
  if (since) return { from: since, season: null, limit: null };
  const season = seasonId(today);
  if (w === 'l14') return { from: addDays(today, -14), season, limit: null };
  if (w === 'l10') return { from: null, season: null, limit: 10 };
  return { from: null, season: season - 10001, limit: null };
}

// FP/G over a window's games; null when there are none (shown as "—").
export const windowFpg = (games: { stats: Record<NhlStat, number> }[], weights: Record<string, number>) =>
  games.length ? nhlPoints(games, weights) / games.length : null;

// Season id as a short label: 20252026 -> "25-26".
export const seasonLabel = (id: number) => `${String(id).slice(2, 4)}-${String(id).slice(6)}`;

// Tonight's venue FP/G (Lineup, display only; independent of the window selector): this season's games at
// that venue, topped up to VENUE_MIN with last season's latest there. null without games.
// Expects games newest first.
export const VENUE_MIN = 8;
export function venueFpg(games: { season: number; home: boolean; stats: Record<NhlStat, number> }[], home: boolean, today: string, weights: Record<string, number>) {
  const season = seasonId(today);
  const now = games.filter((g) => g.home === home && g.season === season);
  const used = [...now, ...games.filter((g) => g.home === home && g.season === season - 10001).slice(0, Math.max(0, VENUE_MIN - now.length))];
  const fpg = windowFpg(used, weights);
  return fpg === null ? null : { fpg, incl: used.length > now.length ? seasonLabel(season - 10001) : null };
}

// Prefix of the refresh warning when the NHL stats fetch failed; the header shows NHL data as stale.
export const NHL_FAILED = 'NHL stats not updated';

// Roster cross-check: a gap over 1.0 FP and over 2% usually means a wrong match.
export const pointsGap = (nhl: number, yahoo: number) => Math.abs(nhl - yahoo) > 1 && Math.abs(nhl - yahoo) > 0.02 * Math.abs(yahoo);

// Accents stripped, lowercase, punctuation dropped: "Tim Stützle" -> "tim stutzle", "J.T. Miller" -> "jt miller".
export const normName = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
export const yahooGroups = (positions: string[]) => [...new Set(positions.map((p) => (p === 'G' ? 'G' : p === 'D' ? 'D' : 'F')))] as Group[];

// Unique name + position group + team; else unique name + group on any team (traded players); else null.
export function matchPlayer(p: { name: string; nhlTeam: string; positions: string[] }, ids: Identity[]) {
  const name = normName(p.name);
  const groups = yahooGroups(p.positions);
  const same = ids.filter((i) => groups.includes(i.group) && normName(i.name) === name);
  const onTeam = same.filter((i) => i.team === toNhlTeam(p.nhlTeam));
  if (onTeam.length === 1) return onTeam[0].id;
  if (onTeam.length === 0 && same.length === 1) return same[0].id;
  return null;
}

// Player search hits (search.d3.nhle.com) as identities, for the last-resort match.
export const searchIdentities = (hits: any[]): Identity[] =>
  hits.map((h) => ({ id: Number(h.playerId), name: h.name, team: h.teamAbbrev ?? h.lastTeamAbbrev ?? '', group: nhlGroup(h.positionCode) }));
