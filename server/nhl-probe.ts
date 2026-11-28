// Phase 1 probe (docs/nhl-plan.md): npm run nhl:probe [YYYY-MM-DD ...]
// Fetches one day from each NHL endpoint we might use, saves trimmed responses as test fixtures in
// server/fixtures/nhl/, and prints whether each one has the fields the plan needs.
// Defaults to yesterday plus Nov 15 of last season (to confirm last season is reachable the same way).
import { mkdir, writeFile } from 'node:fs/promises';
import { addDays, easternDate, seasonStart } from './logic.ts';

const OUT = new URL('./fixtures/nhl/', import.meta.url);
const KEEP_ROWS = 40; // rows kept per fixture; the report uses the full response

type Check = { name: string; url: string; status: number | string; rows?: number; total?: number; fields?: string[]; missing?: string[]; notes: string[] };
const checks: Check[] = [];

const today = easternDate();
const lastSeasonDay = `${Number(seasonStart(today).slice(0, 4)) - 1}-11-15`;
const days = process.argv.slice(2).length ? process.argv.slice(2) : [addDays(today, -1), lastSeasonDay];

// Fields each report must have for the plan. Names are from client libraries, unverified until this runs.
const NEED = {
  'skater/summary': ['playerId', 'gameId', 'gameDate', 'skaterFullName', 'teamAbbrev', 'positionCode', 'homeRoad', 'opponentTeamAbbrev', 'goals', 'assists', 'ppPoints', 'shPoints', 'shots'],
  'skater/realtime': ['playerId', 'gameId', 'hits', 'blockedShots'],
  'goalie/summary': ['playerId', 'gameId', 'gameDate', 'goalieFullName', 'teamAbbrev', 'homeRoad', 'opponentTeamAbbrev', 'wins', 'goalsAgainst', 'saves', 'shutouts'],
};

async function get(name: string, url: string) {
  const check: Check = { name, url, status: 'error', notes: [] };
  checks.push(check);
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    check.status = res.status;
    if (!res.ok) {
      check.notes.push((await res.text()).slice(0, 200));
      return { check, body: null };
    }
    return { check, body: (await res.json()) as any };
  } catch (e) {
    check.notes.push(String((e as Error).cause ?? (e as Error).message));
    return { check, body: null };
  }
}

const save = (file: string, body: unknown) => writeFile(new URL(file, OUT), JSON.stringify(body, null, 2) + '\n');
const fieldsOf = (rows: any[]) => [...new Set(rows.flatMap((r) => Object.keys(r)))].sort();

// One stats report for one day, per game (isGame) rather than season totals (isAggregate).
async function report(path: keyof typeof NEED, day: string) {
  const exp = `gameDate<="${day} 23:59:59" and gameDate>="${day}" and gameTypeId=2`;
  const url = `https://api.nhle.com/stats/rest/en/${path}?isAggregate=false&isGame=true&start=0&limit=-1&cayenneExp=${encodeURIComponent(exp)}`;
  const { check, body } = await get(`${path} ${day}`, url);
  if (!body) return [];
  const rows: any[] = body.data ?? [];
  check.rows = rows.length;
  check.total = body.total;
  check.fields = fieldsOf(rows);
  check.missing = NEED[path].filter((f) => !check.fields!.includes(f));
  const players = new Set(rows.map((r) => r.playerId));
  const games = new Set(rows.map((r) => r.gameId));
  check.notes.push(`${players.size} players, ${games.size} games`);
  if (rows.length && rows.length === players.size && games.size <= 1) check.notes.push('looks aggregated, not per game');
  if (body.total !== undefined && rows.length < body.total) check.notes.push(`limit=-1 was capped at ${rows.length} of ${body.total}`);
  const close = check.fields.filter((f) => /block|hit|pp|sh|shut|win|home|road|opp/i.test(f));
  check.notes.push(`related fields: ${close.join(', ')}`);
  await save(`${path.replace('/', '-')}-${day}.json`, { total: body.total, data: rows.slice(0, KEEP_ROWS) });
  return rows;
}

await mkdir(OUT, { recursive: true });

for (const day of days) {
  const skaters = await report('skater/summary', day);
  await report('skater/realtime', day);
  await report('goalie/summary', day);

  // Paging, for the backfill: does start/limit work, and does total match?
  const exp = encodeURIComponent(`gameDate<="${day} 23:59:59" and gameDate>="${day}" and gameTypeId=2`);
  const page = await get(`paging ${day}`, `https://api.nhle.com/stats/rest/en/skater/summary?isAggregate=false&isGame=true&start=10&limit=5&cayenneExp=${exp}`);
  if (page.body) page.check.notes.push(`start=10&limit=5 returned ${page.body.data?.length} rows, total ${page.body.total}`);

  // Fallback endpoints, in case the reports don't work: a boxscore and one skater's game log.
  const sched = await get(`schedule ${day}`, `https://api-web.nhle.com/v1/schedule/${day}`);
  const gameId = sched.body?.gameWeek?.find((w: any) => w.date === day)?.games?.find((g: any) => g.gameType === 2)?.id;
  if (gameId) {
    const box = await get(`boxscore ${gameId}`, `https://api-web.nhle.com/v1/gamecenter/${gameId}/boxscore`);
    if (box.body) {
      const side = box.body.playerByGameStats?.homeTeam ?? {};
      box.check.fields = fieldsOf([...(side.forwards ?? []), ...(side.defense ?? [])]);
      box.check.notes.push(`goalie fields: ${fieldsOf(side.goalies ?? []).join(', ')}`);
      await save(`boxscore-${day}.json`, box.body);
    }
  } else sched.check.notes.push('no regular-season game found that day');

  const playerId = skaters[0]?.playerId;
  if (playerId) {
    const season = `${day.slice(5) >= '07' ? day.slice(0, 4) : Number(day.slice(0, 4)) - 1}`;
    const log = await get(`game-log ${playerId}`, `https://api-web.nhle.com/v1/player/${playerId}/game-log/${season}${Number(season) + 1}/2`);
    if (log.body) {
      log.check.rows = log.body.gameLog?.length;
      log.check.fields = fieldsOf(log.body.gameLog ?? []);
      await save(`game-log-${day}.json`, { ...log.body, gameLog: (log.body.gameLog ?? []).slice(0, 10) });
    }
  }
}

// Player search, the matching fallback; these two names are the duplicate-name test cases.
for (const q of ['Aho', 'Pettersson']) {
  const s = await get(`search ${q}`, `https://search.d3.nhle.com/api/v1/search/player?culture=en-us&limit=20&q=${q}&active=true`);
  if (Array.isArray(s.body)) {
    s.check.rows = s.body.length;
    s.check.fields = fieldsOf(s.body);
    await save(`search-${q.toLowerCase()}.json`, s.body);
  }
}

await writeFile(new URL('probe-report.json', OUT), JSON.stringify(checks, null, 2) + '\n');
for (const c of checks) {
  console.log(`\n${c.status === 200 ? 'OK ' : 'ERR'} ${c.name} (${c.status})${c.rows !== undefined ? `, ${c.rows} rows` : ''}`);
  if (c.missing?.length) console.log(`    MISSING: ${c.missing.join(', ')}`);
  for (const n of c.notes) console.log(`    ${n}`);
}
const failed = checks.filter((c) => c.status !== 200 || c.missing?.length);
console.log(`\n${failed.length ? `${failed.length} check(s) need a look.` : 'All checks passed.'} Full report: server/fixtures/nhl/probe-report.json`);
