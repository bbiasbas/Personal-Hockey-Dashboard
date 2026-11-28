-- NHL per-game stats (docs/nhl-plan.md), from api.nhle.com/stats/rest. Regular season only.

-- Every NHL player seen in the stats rows, with the team and position group of their latest game.
create table nhl_players (
  id int primary key,
  name text not null,
  team text not null,
  pos_group text not null check (pos_group in ('F', 'D', 'G')),
  last_game date not null
);

-- One row per player per game. Skaters fill the skater stats, goalies the goalie stats; the rest stay 0.
-- season is the NHL's id, e.g. 20262027. team is the team they played for in that game.
create table nhl_player_games (
  player_id int not null,
  game_id bigint not null,
  game_date date not null,
  season int not null,
  team text not null,
  opponent text not null,
  home boolean not null,
  goals int not null default 0,
  assists int not null default 0,
  pp_points int not null default 0,
  sh_points int not null default 0,
  shots int not null default 0,
  hits int not null default 0,
  blocked_shots int not null default 0,
  wins int not null default 0,
  goals_against int not null default 0,
  saves int not null default 0,
  shutouts int not null default 0,
  primary key (player_id, game_id)
);
create index nhl_player_games_date on nhl_player_games (game_date);

-- Yahoo player -> NHL player. Refresh fills 'auto' rows; 'manual' rows (added with SQL) are never overwritten.
create table player_map (
  yahoo_key text primary key,
  nhl_id int not null,
  source text not null check (source in ('auto', 'manual'))
);

-- npm run nhl:backfill progress: the last day fetched, and when a full run finished (one row).
create table nhl_backfill (
  id boolean primary key default true check (id),
  through date not null,
  finished_at timestamptz
);
