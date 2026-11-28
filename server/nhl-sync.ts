// Stores NHL per-game stats and the Yahoo -> NHL player map. Used by npm run nhl:backfill and Refresh.
import { pool } from './db.ts';
import { addDays, easternDate } from './logic.ts';
import { column, fetchReport, getJson, matchPlayer, NHL_STATS, nhlPoints, nhlWeights, parseGames, pointsGap, searchIdentities, seasonId, type Identity, type NhlGame, type NhlStat } from './nhl-stats.ts';
import type { LeagueInfo, Player } from './source.ts';

export const STAT_COLS = NHL_STATS.map(column);
export const statsOf = (row: any) => Object.fromEntries(NHL_STATS.map((s) => [s, row[column(s)]])) as Record<NhlStat, number>;

// Fetches and upserts every regular-season game between two Eastern days (idempotent).
export async function syncNhlStats(from: string, to: string, delayMs = 0) {
  const [summary, realtime, goalies] = [await fetchReport('skater/summary', from, to, getJson, delayMs), await fetchReport('skater/realtime', from, to, getJson, delayMs), await fetchReport('goalie/summary', from, to, getJson, delayMs)];
  const { games, warnings } = parseGames(summary.rows, realtime.rows, goalies.rows);
  await saveGames(games);
  return { games: games.length, warnings: [...summary.warnings, ...realtime.warnings, ...goalies.warnings, ...warnings] };
}

async function saveGames(games: NhlGame[]) {
  if (!games.length) return;
  const rows = games.map((g) => ({ player_id: g.playerId, game_id: g.gameId, game_date: g.date, season: g.season, team: g.team, opponent: g.opponent, home: g.home, ...Object.fromEntries(NHL_STATS.map((s) => [column(s), g.stats[s]])) }));
  const latest = new Map<number, NhlGame>();
  for (const g of games) if (!latest.has(g.playerId) || latest.get(g.playerId)!.date <= g.date) latest.set(g.playerId, g);
  const players = [...latest.values()].map((g) => ({ id: g.playerId, name: g.name, team: g.team, pos_group: g.group, last_game: g.date }));
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(
      `insert into nhl_player_games (player_id, game_id, game_date, season, team, opponent, home, ${STAT_COLS})
       select * from jsonb_to_recordset($1) as x(player_id int, game_id bigint, game_date date, season int, team text, opponent text, home boolean, ${STAT_COLS.map((c) => `${c} int`)})
       on conflict (player_id, game_id) do update set game_date = excluded.game_date, team = excluded.team, opponent = excluded.opponent, home = excluded.home, ${STAT_COLS.map((c) => `${c} = excluded.${c}`)}`,
      [JSON.stringify(rows)],
    );
    // Name, team and position follow the player's latest game.
    await client.query(
      `insert into nhl_players (id, name, team, pos_group, last_game)
       select * from jsonb_to_recordset($1) as x(id int, name text, team text, pos_group text, last_game date)
       on conflict (id) do update set name = excluded.name, team = excluded.team, pos_group = excluded.pos_group, last_game = excluded.last_game
       where excluded.last_game >= nhl_players.last_game`,
      [JSON.stringify(players)],
    );
    await client.query('commit');
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

// Refresh's NHL step: new games, player matching and the roster cross-check. Returns warnings only.
export async function refreshNhl(lg: LeagueInfo, players: Player[], myRoster: { player: Player; yahooPoints: number }[]) {
  const warnings: string[] = [];
  const today = easternDate();
  const yesterday = addDays(today, -1);

  const backfill = (await pool.query('select finished_at from nhl_backfill')).rows[0];
  if (!backfill?.finished_at) warnings.push('NHL backfill has never finished: run npm run nhl:backfill');
  // From a couple of days before the latest stored game (stat corrections) through yesterday.
  const last = (await pool.query("select to_char(max(game_date), 'YYYY-MM-DD') as day from nhl_player_games")).rows[0].day;
  const from = addDays(last ?? yesterday, -2);
  if (from <= yesterday) warnings.push(...(await syncNhlStats(from, yesterday, 100)).warnings);

  // Match every Yahoo player without a manual row: stats identities first, player search last.
  const ids: Identity[] = (await pool.query('select id, name, team, pos_group as "group" from nhl_players')).rows;
  const manual = new Set((await pool.query("select yahoo_key from player_map where source = 'manual'")).rows.map((r) => r.yahoo_key));
  for (const p of players.filter((p) => !manual.has(p.key))) {
    let id = matchPlayer(p, ids);
    if (id === null) {
      const hits = await getJson(`https://search.d3.nhle.com/api/v1/search/player?culture=en-us&limit=20&q=${encodeURIComponent(p.name)}&active=true`).catch(() => []);
      id = matchPlayer(p, searchIdentities(Array.isArray(hits) ? hits : []));
    }
    if (id === null) warnings.push(`No unique NHL match for ${p.name} (${p.positions.join('/')}, ${p.nhlTeam}); no NHL data for them`);
    else await pool.query("insert into player_map (yahoo_key, nhl_id, source) values ($1, $2, 'auto') on conflict (yahoo_key) do update set nhl_id = excluded.nhl_id where player_map.source = 'auto'", [p.key, id]);
  }

  // Cross-check: NHL games scored with the league's weights vs Yahoo's season points.
  const mapped = nhlWeights(lg.statNames, lg.weights);
  warnings.push(...mapped.warnings);
  const { rows } = await pool.query(
    `select m.yahoo_key, ${STAT_COLS.map((c) => `g.${c}`)} from player_map m join nhl_player_games g on g.player_id = m.nhl_id where g.season = $1 and m.yahoo_key = any($2)`,
    [seasonId(today), myRoster.map((r) => r.player.key)],
  );
  const matched = new Set((await pool.query('select yahoo_key from player_map where yahoo_key = any($1)', [myRoster.map((r) => r.player.key)])).rows.map((r) => r.yahoo_key));
  for (const r of myRoster.filter((r) => matched.has(r.player.key))) {
    const nhl = nhlPoints(rows.filter((g) => g.yahoo_key === r.player.key).map((g) => ({ stats: statsOf(g) })), mapped.weights);
    if (pointsGap(nhl, r.yahooPoints)) warnings.push(`NHL season points for ${r.player.name} (${nhl}) differ from Yahoo's (${r.yahooPoints}); check the player match`);
  }
  return warnings;
}
