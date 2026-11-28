-- Caddie Classic: event data (Postgres). Applied by the web app's migration step (phase 4).
-- Every booth write carries a client-generated id so offline replays are idempotent.

create table events (
  id          text primary key,            -- e.g. "devsummit-2026"
  name        text not null,
  starts_on   date,
  ends_on     date,
  created_at  timestamptz not null default now()
);

create table players (
  id          uuid primary key,
  event_id    text not null references events(id),
  first_name  text not null,
  email       text not null,
  company     text,
  consent     boolean not null default false,  -- only email players who consented
  avatar      text,
  created_at  timestamptz not null default now()
);
create index players_event_email on players(event_id, lower(email));

create table holes (
  id          text not null,
  event_id    text not null references events(id),
  name        text not null,
  config      jsonb not null,                -- HoleConfig from @caddie/core (inches on the mat)
  updated_at  timestamptz not null default now(),
  primary key (event_id, id)
);

create table rounds (
  id          uuid primary key,
  event_id    text not null references events(id),
  player_id   uuid not null references players(id),
  hole_id     text not null,
  mode        text not null check (mode in ('drill', 'course')),
  total       integer not null default 0,
  beat_caddie boolean not null default false,
  started_at  timestamptz not null,
  finished_at timestamptz
);
create index rounds_leaderboard on rounds(event_id, total desc) where finished_at is not null;

create table putts (
  id               uuid primary key,
  round_id         uuid not null references rounds(id) on delete cascade,
  seq              integer not null,
  outcome          text not null check (outcome in ('holed', 'missed', 'lost')),
  counted          boolean not null default true,
  start_speed_ips  real,
  final_distance   real,                     -- inches to hole edge, 0 if holed
  closest_approach real,
  min_odds_after_half real,
  stayed_in_route  boolean,
  points           integer not null default 0,
  odds_trace       jsonb,                    -- [{t, p}]
  path             jsonb,                    -- [{t, p: {x, y}}] in mat inches
  started_at       timestamptz not null,
  ended_at         timestamptz not null,
  staff_override   text check (staff_override in ('count_as_holed', 'void')),
  unique (round_id, seq)
);
create index putts_closest_to_pin on putts(final_distance) where outcome = 'missed' and counted;

create table prizes (
  id          uuid primary key,
  round_id    uuid not null references rounds(id),
  prize       text not null,
  awarded_at  timestamptz not null default now(),
  redeemed_at timestamptz
);
