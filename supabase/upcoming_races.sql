-- 出走表・全頭評価用。race_entries は消しません。
-- Supabase の SQL Editor にこのファイルを貼って Run すると、
-- 画面はサンプル出走表の代わりに upcoming_races の行を読みます。
-- 1行が1頭です。同じ race_id の行が1レースになります。

create table if not exists public.upcoming_races (
  id text primary key,
  race_id text not null,
  race_label text not null,
  venue text not null,
  race_no integer not null,
  surface text not null,
  distance integer not null,
  direction text not null,
  track_condition text not null,
  gate integer not null,
  horse_number integer not null,
  horse text not null,
  sex text not null,
  age integer not null,
  impost numeric(4, 1) not null,
  jockey text not null,
  trainer text not null,
  sire text not null,
  prev_finish integer,
  running_style text not null,
  interval text not null,
  ride_streak text not null default 'テン乗り',
  prev_speed_index integer,
  distance_change text not null,
  popularity integer not null,
  win_odds numeric(8, 1) not null,
  best_course_time_sec numeric(6, 1),
  best_course_going text,
  prev_margin_sec numeric(4, 1),
  prev_margin_label text
);

alter table public.upcoming_races add column if not exists best_course_time_sec numeric(6, 1);
alter table public.upcoming_races add column if not exists best_course_going text;
alter table public.upcoming_races add column if not exists prev_margin_sec numeric(4, 1);
alter table public.upcoming_races add column if not exists prev_margin_label text;
alter table public.upcoming_races add column if not exists ride_streak text;
alter table public.upcoming_races add column if not exists prev_speed_index integer;

comment on column public.upcoming_races.interval is 'レース間隔。連闘、中1週、中2週、中3週、休み明け。';
comment on column public.upcoming_races.ride_streak is '乗り替わりと継続回数。テン乗り、継続2戦目、3〜4戦目、5戦目以上。';
comment on column public.upcoming_races.prev_speed_index is '前走のスピード指数。';

alter table public.upcoming_races enable row level security;

drop policy if exists "public can read upcoming races" on public.upcoming_races;
create policy "public can read upcoming races"
  on public.upcoming_races
  for select
  to anon, authenticated
  using (true);

grant select on table public.upcoming_races to anon, authenticated;
