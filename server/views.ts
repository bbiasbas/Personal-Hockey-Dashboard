import { ensureDb, pool } from './db.ts';
import { NHL_FAILED, seasonId, venueFpg, windowFpg, windowGames, type StatWindow } from './nhl-stats.ts';
import { STAT_COLS, statsOf } from './nhl-sync.ts';
import { addDays, BENCH_SLOTS, daysBetween, easternDate, gamesLeft, gamesPlayed, hotCold, lineupFlag, perGame, projectedFinish, seasonStart, SLOT_ORDER, teamGames, type Game } from './logic.ts';

type PlayerRow = { key: string; name: string; positions: string[]; nhl_team: string; status: string | null };
type Line = { points: number; games: number | null };

// Everything the three views share, from the latest successful refresh.
async function base(window: StatWindow) {
  await ensureDb();
  const latest = (await pool.query('select id from refreshes where finished_at is not null and error is null order by id desc limit 1')).rows[0];
  if (!latest) return null;
  const league = (await pool.query("select key, name, my_team_key, week, to_char(week_start, 'YYYY-MM-DD') as week_start, to_char(week_end, 'YYYY-MM-DD') as week_end from league")).rows[0];
  if (!league) return null;
  const games: Game[] = (await pool.query("select to_char(day, 'YYYY-MM-DD') as day, home, away, start_utc from nhl_games")).rows.map((g) => ({ day: g.day, home: g.home, away: g.away, startUtc: g.start_utc.toISOString() }));
  const stats = new Map<string, Record<string, Line>>();
  for (const r of (await pool.query('select player_key, period, points::float8 as points, games from player_stats where refresh_id = $1', [latest.id])).rows) {
    stats.set(r.player_key, { ...stats.get(r.player_key), [r.period]: { points: r.points, games: r.games } });
  }
  const today = easternDate();
  const windowStart = { season: seasonStart(today), lastmonth: addDays(today, -30), lastweek: addDays(today, -7) };

  // Real NHL games played per matched player and window, through yesterday.
  const nhlGp = new Map<string, Record<string, number>>();
  const gpRows = await pool.query(
    `select m.yahoo_key, count(g.game_id)::int as season, (count(g.game_id) filter (where g.game_date >= $2))::int as lastmonth, (count(g.game_id) filter (where g.game_date >= $3))::int as lastweek
     from player_map m left join nhl_player_games g on g.player_id = m.nhl_id and g.season = $1 and g.game_date < $4 group by 1`,
    [seasonId(today), windowStart.lastmonth, windowStart.lastweek, today], // by season id: 2026-27 started Sep 29
  );
  for (const r of gpRows.rows) nhlGp.set(r.yahoo_key, r);

  // Fantasy points per game in a window: Yahoo's GP if sent, else NHL games for matched players, else team games.
  // shortcut: unmatched players fall back to team games, overstating GP for scratched/injured players and backup goalies
  const fpg = (p: PlayerRow, period: 'season' | 'lastmonth' | 'lastweek') => {
    const line = stats.get(p.key)?.[period];
    if (!line) return 0;
    return perGame(line.points, gamesPlayed(line.games, nhlGp.get(p.key)?.[period], () => teamGames(games, p.nhl_team, windowStart[period], addDays(today, -1)).length));
  };
  const left = (p: PlayerRow) => gamesLeft(games, p.nhl_team, today, league.week_end);

  // FP/G in the selected window: Yahoo's L30, or stored NHL games scored with the league's weights.
  // Unmatched players and players with no games in the window get null ("—").
  const nhlFpg = new Map<string, number | null>();
  const weights: Record<string, number> = Object.fromEntries((await pool.query('select stat, weight::float8 as weight from nhl_weights')).rows.map((r) => [r.stat, r.weight]));
  if (window !== 'l30') {
    const { from, season, limit } = windowGames(window, today);
    const { rows } = await pool.query(
      `select m.yahoo_key, g.* from player_map m cross join lateral (
         select ${STAT_COLS} from nhl_player_games g
         where g.player_id = m.nhl_id and g.game_date < $1 and ($2::date is null or g.game_date >= $2) and ($3::int is null or g.season = $3)
         order by g.game_date desc limit $4) g`,
      [today, from, season, limit],
    );
    const byPlayer = new Map<string, { stats: ReturnType<typeof statsOf> }[]>();
    for (const r of rows) byPlayer.set(r.yahoo_key, [...(byPlayer.get(r.yahoo_key) ?? []), { stats: statsOf(r) }]);
    for (const [key, g] of byPlayer) nhlFpg.set(key, windowFpg(g, weights));
  }
  const windowFpgOf = (p: PlayerRow) => (window === 'l30' ? fpg(p, 'lastmonth') : (nhlFpg.get(p.key) ?? null));
  return { league, games, stats, today, fpg, windowFpgOf, left, nhlWeights: weights };
}

const PLAYER_COLS = 'p.key, p.name, p.positions, p.nhl_team, p.status';

export async function lineupView(day: string | undefined, window: StatWindow) {
  const b = await base(window);
  if (!b) return null;
  const days = daysBetween(b.league.week_start, b.league.week_end);
  const d = day && days.includes(day) ? day : days.includes(b.today) ? b.today : days[0];
  const { rows } = await pool.query(`select r.slot, ${PLAYER_COLS} from rosters r join players p on p.key = r.player_key where r.team_key = $1 and r.day = $2`, [b.league.my_team_key, d]);
  // This and last season's NHL games before today, per matched roster player, for the venue FP/G.
  const season = seasonId(b.today);
  const nhl = await pool.query(
    `select m.yahoo_key, g.home, g.season, ${STAT_COLS.map((c) => `g.${c}`)} from player_map m join nhl_player_games g on g.player_id = m.nhl_id
     where m.yahoo_key = any($1) and g.season in ($2, $3) and g.game_date < $4 order by g.game_date desc`,
    [rows.map((p) => p.key), season, season - 10001, b.today],
  );
  const venueOf = (key: string, home: boolean) =>
    venueFpg(nhl.rows.filter((r) => r.yahoo_key === key).map((r) => ({ season: r.season, home: r.home, stats: statsOf(r) })), home, b.today, b.nhlWeights);
  const players = rows.map((p) => {
    const game = b.games.find((g) => g.day === d && (g.home === p.nhl_team || g.away === p.nhl_team));
    const home = game?.home === p.nhl_team;
    const tonight = game ? { home, opponent: home ? game.away : game.home, startUtc: game.startUtc, venue: venueOf(p.key, home) } : null;
    return { key: p.key, name: p.name, positions: p.positions, team: p.nhl_team, status: p.status, slot: p.slot as string, tonight, fpg: b.windowFpgOf(p), season: b.fpg(p, 'season'), flag: lineupFlag(p.slot, !!game) };
  });
  players.sort((x, y) => SLOT_ORDER.indexOf(x.slot) - SLOT_ORDER.indexOf(y.slot));
  return { day: d, days, players };
}

export async function waiversView(window: StatWindow) {
  const b = await base(window);
  if (!b) return null;
  const { rows } = await pool.query(`select ${PLAYER_COLS} from free_agents f join players p on p.key = f.player_key order by f.rank`);
  return rows.map((p) => {
    const l7 = b.fpg(p, 'lastweek');
    const fpg = b.windowFpgOf(p);
    const gl = b.left(p);
    // The L7 hint always compares against L30 (both Yahoo), whatever the window.
    return { key: p.key, name: p.name, positions: p.positions, team: p.nhl_team, status: p.status, gamesLeft: gl, fpg, l7, hotCold: hotCold(l7, b.fpg(p, 'lastmonth')), season: b.fpg(p, 'season'), score: (fpg ?? 0) * gl };
  });
}

export async function matchupView(window: StatWindow) {
  const b = await base(window);
  if (!b) return null;
  const teams = (await pool.query('select team_key, name, points::float8 as points, is_mine from matchup order by is_mine desc')).rows;
  const result = [];
  for (const t of teams) {
    // Each team's latest stored lineup (yours has every week day; the opponent's has today).
    const { rows } = await pool.query(
      `select r.slot, ${PLAYER_COLS} from rosters r join players p on p.key = r.player_key
       where r.team_key = $1 and r.day = (select max(day) from rosters where team_key = $1 and day <= $2)`,
      [t.team_key, b.today < b.league.week_start ? b.league.week_start : b.today],
    );
    const starters = rows
      .filter((p) => !BENCH_SLOTS.includes(p.slot))
      .sort((x, y) => SLOT_ORDER.indexOf(x.slot) - SLOT_ORDER.indexOf(y.slot))
      .map((p) => ({ key: p.key, name: p.name, slot: p.slot as string, gamesLeft: b.left(p), fpg: b.windowFpgOf(p) ?? 0, weekPoints: b.stats.get(p.key)?.week?.points ?? 0 }));
    result.push({ key: t.team_key, name: t.name, isMine: t.is_mine, points: t.points, gamesLeft: starters.reduce((s, p) => s + p.gamesLeft, 0), projected: projectedFinish(t.points, starters), starters });
  }
  const daysLeft = daysBetween(b.today < b.league.week_start ? b.league.week_start : b.today, b.league.week_end).length;
  return { week: b.league.week, weekStart: b.league.week_start, weekEnd: b.league.week_end, daysLeft, teams: result };
}

export async function lastRefresh() {
  const r = (await pool.query('select finished_at, error, warnings from refreshes where finished_at is not null order by id desc limit 1')).rows[0];
  if (!r) return null;
  // NHL data is stale when the last refresh couldn't fetch it; the header shows the last stored game day.
  const nhlThrough: string | null = (await pool.query("select to_char(max(game_date), 'YYYY-MM-DD') as day from nhl_player_games")).rows[0].day;
  const warnings: string[] = r.warnings;
  return { finishedAt: r.finished_at.toISOString() as string, error: r.error as string | null, warnings, nhlStale: warnings.some((w) => w.startsWith(NHL_FAILED)), nhlThrough };
}

export type LineupView = NonNullable<Awaited<ReturnType<typeof lineupView>>>;
export type WaiverRow = NonNullable<Awaited<ReturnType<typeof waiversView>>>[number];
export type MatchupView = NonNullable<Awaited<ReturnType<typeof matchupView>>>;
export type Status = { yahooConnected: boolean; db: 'ok' | 'down'; dbError?: string; lastRefresh: Awaited<ReturnType<typeof lastRefresh>> };
