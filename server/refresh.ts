import { ensureDb, pool } from './db.ts';
import { addDays, daysBetween, easternDate, fantasyPoints, NHL_TEAMS, seasonStart } from './logic.ts';
import { fetchGoalieStarts, fetchSchedule, fetchStrength } from './nhl.ts';
import { NHL_FAILED, nhlWeights } from './nhl-stats.ts';
import { refreshNhl } from './nhl-sync.ts';
import type { FantasySource, Period, Player, RosterEntry, StatLine } from './source.ts';
import { savePlan } from './views.ts';

const FREE_AGENTS = 100;
const FREE_AGENT_GOALIES = 25; // skaters crowd goalies out of the top 100, so goalies get their own list

// Pulls everything the dashboard shows from Yahoo + the NHL schedule, then writes it in one transaction.
export async function refresh(source: FantasySource) {
  await ensureDb();
  const { rows } = await pool.query('insert into refreshes default values returning id');
  const refreshId: number = rows[0].id;
  try {
    const warnings: string[] = [];
    const today = easternDate();
    const teamKey = process.env.YAHOO_TEAM_KEY || (await source.myTeamKey());
    const lg = await source.league(teamKey);
    const opponent = lg.teams.find((t) => t.key !== teamKey);
    const rosterDay = today < lg.weekStart ? lg.weekStart : today > lg.weekEnd ? lg.weekEnd : today;

    // Your lineup for every day of the matchup week (for the day arrows), the opponent's for today.
    const rosters: { team: string; day: string; entries: RosterEntry[] }[] = [];
    for (const day of daysBetween(lg.weekStart, lg.weekEnd)) rosters.push({ team: teamKey, day, entries: await source.roster(teamKey, day) });
    if (opponent) rosters.push({ team: opponent.key, day: rosterDay, entries: await source.roster(opponent.key, rosterDay) });
    const top = await source.freeAgents(lg.key, FREE_AGENTS);
    const goalies = (await source.freeAgents(lg.key, FREE_AGENT_GOALIES, 'G')).filter((g) => !top.some((p) => p.key === g.key));
    const freeAgents = [...top, ...goalies];

    const players = new Map<string, Player>();
    for (const r of rosters) for (const e of r.entries) players.set(e.player.key, e.player);
    for (const p of freeAgents) players.set(p.key, p);
    const keys = [...players.keys()];
    const startersToday = rosters.filter((r) => r.day === rosterDay).flatMap((r) => r.entries.map((e) => e.player.key));

    const periods: [string, Period, string[]][] = [
      ['season', 'season', keys],
      ['lastmonth', 'lastmonth', keys],
      ['lastweek', 'lastweek', keys],
      ['week', { week: lg.week }, startersToday],
    ];
    const lines: [string, Map<string, StatLine>][] = [];
    for (const [name, period, playerKeys] of periods) lines.push([name, await source.stats(lg.key, playerKeys, period)]);

    // Yahoo sends GP when the league tracks it; otherwise views fall back to the team's NHL games.
    const gpIds = Object.keys(lg.statNames).filter((id) => lg.statNames[id] === 'GP');
    const gamesOf = (line: StatLine) => gpIds.map((id) => line.stats[id]).find((v) => v !== undefined) ?? null;

    // Cross-check: our math with your league's weights should match Yahoo's season points.
    for (const r of rosters.filter((r) => r.team === teamKey && r.day === rosterDay)) {
      for (const e of r.entries) {
        const line = lines[0][1].get(e.player.key);
        if (!line) continue;
        const ours = fantasyPoints(line.stats, lg.weights);
        if (Math.abs(ours - line.points) > 0.05) warnings.push(`Points mismatch for ${e.player.name}: Yahoo ${line.points}, ours ${ours}`);
      }
    }
    for (const team of new Set([...players.values()].map((p) => p.nhlTeam))) {
      if (team && !NHL_TEAMS.has(team)) warnings.push(`Unknown NHL team abbreviation from Yahoo: ${team}`);
    }

    // NHL per-game stats: a failure is a warning, Yahoo data still saves.
    const myRoster = rosters.filter((r) => r.team === teamKey && r.day === rosterDay).flatMap((r) => r.entries.map((e) => ({ player: e.player, yahooPoints: lines[0][1].get(e.player.key)?.points ?? 0 })));
    try {
      warnings.push(...(await refreshNhl(lg, [...players.values()], myRoster)));
    } catch (e) {
      warnings.push(`${NHL_FAILED}: ${(e as Error).message}`);
    }

    // Schedule: from a week before the last stored game day (or season start) through week end.
    const { rows: last } = await pool.query("select to_char(max(day), 'YYYY-MM-DD') as day from nhl_games");
    const from = last[0].day ? addDays(last[0].day, -7) : seasonStart(today);
    const schedule = await fetchSchedule(from, lg.weekEnd);
    const strength = await fetchStrength();
    const adds = await source.adds(teamKey, lg.weekStart, lg.weekEnd);

    // Starting goalies for today and tomorrow; a failed scrape only means goalie starts show as projected.
    const goalieDays: { day: string; starts: Awaited<ReturnType<typeof fetchGoalieStarts>> }[] = [];
    for (const day of [today, addDays(today, 1)]) {
      try {
        goalieDays.push({ day, starts: await fetchGoalieStarts(day) });
      } catch (e) {
        warnings.push(`Starting goalies for ${day} unavailable, so goalie starts show as projected only: ${(e as Error).message}`);
      }
    }

    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('delete from league; delete from matchup; delete from rosters; delete from free_agents; delete from team_strength; delete from nhl_weights');
      for (const [stat, w] of Object.entries(nhlWeights(lg.statNames, lg.weights).weights)) await client.query('insert into nhl_weights (stat, weight) values ($1, $2)', [stat, w]);
      await client.query(
        'insert into league (key, name, my_team_key, week, week_start, week_end, max_weekly_adds, roster_slots, adds_used, added_this_week) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [lg.key, lg.name, teamKey, lg.week, lg.weekStart, lg.weekEnd, lg.maxWeeklyAdds, JSON.stringify(lg.rosterSlots), adds.length, [...new Set(adds)]],
      );
      for (const t of strength) await client.query('insert into team_strength (team, gf_per_game, ga_per_game) values ($1, $2, $3)', [t.team, t.gfPerGame, t.gaPerGame]);
      for (const { day, starts } of goalieDays) {
        await client.query('delete from goalie_starts where day = $1', [day]);
        for (const g of starts) await client.query('insert into goalie_starts (day, team, goalie, status) values ($1, $2, $3, $4) on conflict do nothing', [day, g.team, g.goalie, g.status]);
      }
      for (const t of lg.teams) await client.query('insert into matchup (team_key, name, points, is_mine) values ($1, $2, $3, $4)', [t.key, t.name, t.points, t.key === teamKey]);
      for (const p of players.values()) {
        await client.query(
          `insert into players (key, name, positions, nhl_team, status) values ($1, $2, $3, $4, $5)
           on conflict (key) do update set name = excluded.name, positions = excluded.positions, nhl_team = excluded.nhl_team, status = excluded.status`,
          [p.key, p.name, p.positions, p.nhlTeam, p.status],
        );
      }
      for (const r of rosters) for (const e of r.entries) await client.query('insert into rosters (team_key, day, player_key, slot) values ($1, $2, $3, $4)', [r.team, r.day, e.player.key, e.slot]);
      for (const [i, p] of freeAgents.entries()) await client.query('insert into free_agents (player_key, rank, waiver_date) values ($1, $2, $3) on conflict do nothing', [p.key, i + 1, p.waiverDate]);
      for (const [period, map] of lines) {
        for (const [key, line] of map) await client.query('insert into player_stats (refresh_id, player_key, period, points, games) values ($1, $2, $3, $4, $5)', [refreshId, key, period, line.points, gamesOf(line)]);
      }
      for (const g of schedule) {
        await client.query('insert into nhl_games (id, day, home, away, start_utc) values ($1, $2, $3, $4, $5) on conflict (id) do update set day = excluded.day, start_utc = excluded.start_utc', [g.id, g.day, g.home, g.away, g.startUtc]);
      }
      await client.query('update refreshes set finished_at = now(), warnings = $2 where id = $1', [refreshId, warnings]);
      await client.query('commit');
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }

    // The week plan reads what was just stored. A planner failure shouldn't hide the fresh data.
    try {
      await savePlan(refreshId);
    } catch (e) {
      await pool.query('update refreshes set warnings = warnings || $2 where id = $1', [refreshId, [`Week plan failed: ${(e as Error).message}`]]);
    }
  } catch (e) {
    await pool.query('update refreshes set finished_at = now(), error = $2 where id = $1', [refreshId, (e as Error).message]);
    throw e;
  }
}
