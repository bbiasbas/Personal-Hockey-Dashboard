-- This season's league weights by NHL stat (goals, ppPoints, ...), mapped from Yahoo on each refresh.
-- Views score NHL games with them for the L14, L10 games and Last season windows.
create table nhl_weights (
  stat text primary key,
  weight numeric not null
);
