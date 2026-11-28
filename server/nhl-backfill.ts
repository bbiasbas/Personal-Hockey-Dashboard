// npm run nhl:backfill [YYYY-MM-DD]: every NHL regular-season game of last season and this one, through
// yesterday, in week chunks. Progress is saved per chunk, so a rerun resumes where a failed one stopped;
// after a finished run it starts over (upserts are idempotent). A date argument starts there instead.
import { ensureDb, pool } from './db.ts';
import { addDays, easternDate, seasonStart } from './logic.ts';
import { syncNhlStats } from './nhl-sync.ts';

const CHUNK_DAYS = 7;
const DELAY_MS = 150; // between requests; the API is free and unofficial, so stay polite

await ensureDb();
const today = easternDate();
const yesterday = addDays(today, -1);
const first = `${Number(seasonStart(today).slice(0, 4)) - 1}-10-01`;
const state = (await pool.query("select to_char(through, 'YYYY-MM-DD') as through, finished_at from nhl_backfill")).rows[0];
const start = process.argv[2] ?? (state && !state.finished_at ? addDays(state.through, 1) : first);
if (start !== first) console.log(`Resuming from ${start}`);

const warnings: string[] = [];
for (let from = start; from <= yesterday; from = addDays(from, CHUNK_DAYS)) {
  const to = addDays(from, CHUNK_DAYS - 1) < yesterday ? addDays(from, CHUNK_DAYS - 1) : yesterday;
  const r = await syncNhlStats(from, to, DELAY_MS);
  warnings.push(...r.warnings);
  for (const w of r.warnings) console.warn(`  ${w}`);
  await pool.query("insert into nhl_backfill (through, finished_at) values ($1, null) on conflict (id) do update set through = excluded.through, finished_at = null", [to]);
  console.log(`${from}..${to}: ${r.games} player games`);
}
await pool.query('update nhl_backfill set finished_at = now()');

const { rows } = await pool.query('select season, count(*)::int as games, count(distinct player_id)::int as players, min(game_date)::text as first, max(game_date)::text as last from nhl_player_games group by season order by season');
console.table(rows);
console.log(warnings.length ? `${warnings.length} warning(s) above.` : 'No warnings.');
await pool.end();
