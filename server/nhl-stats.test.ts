import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gamesPlayed } from './logic.ts';
import { column, fetchReport, matchPlayer, nhlPoints, nhlWeights, normName, parseGames, pointsGap, searchIdentities, seasonId, seasonLabel, sinceOf, toWindow, venueFpg, windowFpg, windowGames, type Identity } from './nhl-stats.ts';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/nhl/${name}.json`, import.meta.url), 'utf8'));
const DAY = '2026-11-27';
const summary = fixture(`skater-summary-${DAY}`).data;
const realtime = fixture(`skater-realtime-${DAY}`).data;
const goalies = fixture(`goalie-summary-${DAY}`).data;

test('parseGames joins summary + realtime on player and game, and adds goalies', () => {
  const rt = realtime[0];
  // The trimmed fixtures sort differently, so give the first realtime row a matching summary row.
  const s = { ...summary[0], playerId: rt.playerId, gameId: rt.gameId };
  const { games, warnings } = parseGames([s, summary[0]], [rt], goalies.slice(0, 2));
  assert.equal(games.length, 4);
  const joined = games.find((g) => g.playerId === rt.playerId)!;
  assert.equal(joined.stats.hits, rt.hits);
  assert.equal(joined.stats.blockedShots, rt.blockedShots);
  assert.equal(joined.stats.shots, s.shots);
  assert.deepEqual(warnings, ['NHL: 1 skater games without realtime stats (hits/blocks stored as 0)']);

  const terry = games.find((g) => g.playerId === 8478873)!;
  assert.deepEqual({ ...terry, stats: undefined }, { playerId: 8478873, gameId: 2026020409, date: DAY, season: 20262027, name: 'Troy Terry', team: 'ANA', opponent: 'LAK', home: true, group: 'F', stats: undefined });
  const hofer = games.find((g) => g.name === 'Joel Hofer')!;
  assert.equal(hofer.group, 'G');
  assert.deepEqual([hofer.stats.wins, hofer.stats.goalsAgainst, hofer.stats.saves, hofer.stats.goals], [1, 3, 25, 0]);
});

test('parseGames collapses duplicate rows and flags realtime rows with no summary', () => {
  const { games, warnings } = parseGames([summary[0], summary[0]], [realtime[0]], []);
  assert.equal(games.length, 1);
  assert.match(warnings.join(), /1 realtime rows without a summary row/);
});

// Serves rows like the API: at most 100 per request, from ?start=.
const pager = (rows: unknown[], total = rows.length) => {
  const urls: string[] = [];
  const get = async (url: string) => {
    urls.push(url);
    const start = Number(new URL(url).searchParams.get('start'));
    return { total, data: rows.slice(start, start + 100) };
  };
  return { urls, get };
};
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ playerId: 1000 + i, gameId: 2026020001 }));

test('fetchReport pages by rows received until total', async () => {
  const { urls, get } = pager(many(250));
  const { rows, warnings } = await fetchReport('skater/summary', '2026-11-20', '2026-11-26', get);
  assert.equal(rows.length, 250);
  assert.deepEqual(warnings, []);
  assert.deepEqual(urls.map((u) => new URL(u).searchParams.get('start')), ['0', '100', '200']);
  const q = new URL(urls[0]).searchParams;
  assert.equal(q.get('cayenneExp'), 'gameDate>="2026-11-20" and gameDate<="2026-11-26 23:59:59" and gameTypeId=2');
  assert.equal(q.get('isGame'), 'true');
  assert.match(q.get('sort')!, /gameId.*playerId/);
});

test('fetchReport warns on duplicates and on missing rows', async () => {
  const dup = many(150);
  dup[120] = dup[5];
  assert.match((await fetchReport('x', 'a', 'b', pager(dup).get)).warnings[0], /149 unique rows of 150 \(1 duplicates\)/);
  // API says 180 but stops sending after 150: stop, and warn.
  assert.match((await fetchReport('x', 'a', 'b', pager(many(150), 180).get)).warnings[0], /150 unique rows of 180/);
});

// Yahoo NHL stat ids, with GP reused by skaters and goalies.
const STAT_NAMES = { '1': 'G', '2': 'A', '8': 'PPP', '11': 'SHP', '14': 'SOG', '31': 'HIT', '32': 'BLK', '19': 'W', '22': 'GA', '25': 'SV', '27': 'SHO', '29': 'GP', '18': 'GP', '4': '+/-' };
const WEIGHTS = { '1': 5, '2': 3.5, '8': 1.25, '11': 1.25, '14': 0.5, '31': 0.35, '32': 0.65, '19': 3, '22': -1, '25': 0.25, '27': 3 };

test('stat mapping by Yahoo display name scores NHL rows like Yahoo', () => {
  const { weights, warnings } = nhlWeights(STAT_NAMES, WEIGHTS);
  assert.deepEqual(warnings, []);
  assert.deepEqual(weights, { goals: 5, assists: 3.5, ppPoints: 1.25, shPoints: 1.25, shots: 0.5, hits: 0.35, blockedShots: 0.65, wins: 3, goalsAgainst: -1, saves: 0.25, shutouts: 3 });
  const zero = { goals: 0, assists: 0, ppPoints: 0, shPoints: 0, shots: 0, hits: 0, blockedShots: 0, wins: 0, goalsAgainst: 0, saves: 0, shutouts: 0 };
  // Same lines as logic.test.ts: 16.6 for the skater, 8.5 for the goalie.
  assert.equal(nhlPoints([{ stats: { ...zero, goals: 1, assists: 2, ppPoints: 1, shots: 4, hits: 2, blockedShots: 1 } }], weights), 16.6);
  assert.equal(nhlPoints([{ stats: { ...zero, wins: 1, goalsAgainst: 2, saves: 30 } }, { stats: zero }], weights), 8.5);
});

test('weighted stats with no mapping, or one name with two weights, warn', () => {
  const { weights, warnings } = nhlWeights({ ...STAT_NAMES, '40': 'SV' }, { '4': 1, '25': 0.25, '40': 0.2, '29': 0 });
  assert.deepEqual(weights, { saves: 0.25 });
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /\+\/- \(weight 1\) has no NHL mapping/);
  assert.match(warnings[1], /SV has two ids with different weights \(0.25, 0.2\)/);
});

test('names normalize: accents, case, punctuation', () => {
  assert.equal(normName('Tim Stützle'), 'tim stutzle');
  assert.equal(normName('J.T. Miller'), 'jt miller');
  assert.equal(normName("  Ryan O'Reilly "), 'ryan oreilly');
  assert.equal(normName('Pierre-Luc Dubois'), 'pierreluc dubois');
});

const ids: Identity[] = [
  ...searchIdentities(fixture('search-pettersson')),
  { id: 8478427, name: 'Sebastian Aho', team: 'CAR', group: 'F' },
  { id: 8480222, name: 'Sebastian Aho', team: 'NYI', group: 'D' },
  { id: 1, name: 'Mike Traded', team: 'TOR', group: 'F' },
  { id: 2, name: 'Same Name', team: 'BOS', group: 'F' },
  { id: 3, name: 'Same Name', team: 'NYR', group: 'F' },
];

test('matching tells the two Elias Petterssons apart by position group', () => {
  assert.equal(matchPlayer({ name: 'Elias Pettersson', nhlTeam: 'Van', positions: ['C'] }, ids), 8480012);
  assert.equal(matchPlayer({ name: 'Elias Pettersson', nhlTeam: 'Van', positions: ['D'] }, ids), 8483678);
});

test('matching tells the two Sebastian Ahos apart', () => {
  assert.equal(matchPlayer({ name: 'Sebastian Aho', nhlTeam: 'Car', positions: ['C', 'LW'] }, ids), 8478427);
  assert.equal(matchPlayer({ name: 'Sebastian Aho', nhlTeam: 'NYI', positions: ['D'] }, ids), 8480222);
});

test('matching: traded players by name + group, ambiguous or unknown is no match', () => {
  assert.equal(matchPlayer({ name: 'Mike Traded', nhlTeam: 'EDM', positions: ['RW'] }, ids), 1);
  assert.equal(matchPlayer({ name: 'Mike Traded', nhlTeam: 'EDM', positions: ['G'] }, ids), null);
  assert.equal(matchPlayer({ name: 'Same Name', nhlTeam: 'BOS', positions: ['C'] }, ids), 2);
  assert.equal(matchPlayer({ name: 'Same Name', nhlTeam: 'EDM', positions: ['C'] }, ids), null);
  assert.equal(matchPlayer({ name: 'Nobody', nhlTeam: 'EDM', positions: ['C'] }, ids), null);
  // The player search only knows one Aho; it still can't turn the NYI defenseman into the CAR forward.
  assert.equal(matchPlayer({ name: 'Sebastian Aho', nhlTeam: 'NYI', positions: ['D'] }, searchIdentities(fixture('search-aho'))), null);
});

test('roster cross-check needs more than 1.0 FP and 2% to warn', () => {
  assert.equal(pointsGap(100.9, 100), false);
  assert.equal(pointsGap(101.5, 100), false); // 1.5 FP but only 1.5%
  assert.equal(pointsGap(103, 100), true);
  assert.equal(pointsGap(10.8, 10), false); // 8% but only 0.8 FP
});

test('fpg games: Yahoo GP, else NHL GP for matched players, else team games', () => {
  assert.equal(gamesPlayed(12, 10, () => 20), 12);
  assert.equal(gamesPlayed(null, 10, () => 20), 10);
  assert.equal(gamesPlayed(null, 0, () => 20), 0);
  assert.equal(gamesPlayed(null, undefined, () => 20), 20);
});

test('season ids and stat columns', () => {
  assert.equal(seasonId('2026-11-28'), 20262027);
  assert.equal(seasonId('2027-03-01'), 20262027);
  assert.equal(column('blockedShots'), 'blocked_shots');
  assert.equal(column('ppPoints'), 'pp_points');
});

test('windows: L14 is dated within this season, L10 is the last 10 games, Last season is a season id', () => {
  assert.deepEqual(windowGames('l14', '2026-11-28'), { from: '2026-11-14', season: 20262027, limit: null });
  assert.deepEqual(windowGames('l10', '2026-11-28'), { from: null, season: null, limit: 10 });
  assert.deepEqual(windowGames('last', '2026-11-28'), { from: null, season: 20252026, limit: null });
  assert.deepEqual(windowGames('last', '2027-03-01'), { from: null, season: 20252026, limit: null });
  // Early October: L14 stays in the new season (the query filters by season id), so it never crosses seasons.
  assert.equal(windowGames('l14', '2026-10-05').season, 20262027);
});

test('window FP/G scores NHL games with the league weights; no games is null', () => {
  const zero = { goals: 0, assists: 0, ppPoints: 0, shPoints: 0, shots: 0, hits: 0, blockedShots: 0, wins: 0, goalsAgainst: 0, saves: 0, shutouts: 0 };
  const { weights } = nhlWeights(STAT_NAMES, WEIGHTS);
  assert.equal(windowFpg([{ stats: { ...zero, goals: 1 } }, { stats: { ...zero, assists: 2 } }], weights), 6);
  assert.equal(windowFpg([], weights), null);
});

test('venue FP/G uses this season at that venue, topping up to 8 games from last season', () => {
  const zero = { goals: 0, assists: 0, ppPoints: 0, shPoints: 0, shots: 0, hits: 0, blockedShots: 0, wins: 0, goalsAgainst: 0, saves: 0, shutouts: 0 };
  const { weights } = nhlWeights(STAT_NAMES, WEIGHTS);
  const g = (season: number, home: boolean, goals: number) => ({ season, home, stats: { ...zero, goals } });
  const today = '2026-11-28';
  const homeNow = Array.from({ length: 8 }, () => g(20262027, true, 1));
  const old = [g(20252026, true, 0), g(20252026, false, 2), g(20242025, false, 9)];
  // 8 home games this season: last season's are ignored.
  assert.deepEqual(venueFpg([...homeNow, ...old], true, today, weights), { fpg: 5, incl: null });
  // 1 away game this season: last season's away games are added (not 2024-25's), and labelled.
  assert.deepEqual(venueFpg([g(20262027, false, 0), ...old], false, today, weights), { fpg: 5, incl: '25-26' });
  // 6 away games this season: topped up to 8 with last season's 2 latest (newest first), not the older 9-goal game.
  const awayNow = Array.from({ length: 6 }, () => g(20262027, false, 0));
  const awayOld = [g(20252026, false, 1), g(20252026, false, 1), g(20252026, false, 9)];
  assert.deepEqual(venueFpg([...awayNow, ...awayOld], false, today, weights), { fpg: 1.25, incl: '25-26' });
  // Only last season's games: still labelled.
  assert.deepEqual(venueFpg(old, true, today, weights), { fpg: 0, incl: '25-26' });
  assert.equal(venueFpg(homeNow, false, today, weights), null);
  assert.equal(seasonLabel(20262027), '26-27');
});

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

test('unknown window query values fall back to L30', () => {
  assert.equal(toWindow('l10'), 'l10');
  assert.equal(toWindow('bogus'), 'l30');
  assert.equal(toWindow(undefined), 'l30');
});
