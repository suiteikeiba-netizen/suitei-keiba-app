-- 出走表・全頭評価用。race_entries は消しません。
-- Supabase の SQL Editor にこのファイルを貼って Run すると、
-- 画面はサンプル出走表の代わりに upcoming_races の行を読みます。
-- 1行が1頭です。同じ race_id の行が1レースになります。
--
-- 列は増やしていません。開催日・発走時刻・レース名は既存の文字列に入れます。
-- race_id:    YYYY-MM-DD|競馬場|レース番号   例 2026-11-28|東京|1
-- race_label: HH:MM レース名                 例 10:05 2歳未勝利
-- 画面は race_id の日付と venue で開催タブを作り、race_no 順にレースを縦に並べます。
-- JRA-VAN の出馬表も同じ race_id / race_label の形で入れると、全場・全レースが同じ一覧になります。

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
alter table public.upcoming_races add column if not exists body_weight integer;
alter table public.upcoming_races add column if not exists body_weight_diff integer;
alter table public.upcoming_races add column if not exists going_turf text;
alter table public.upcoming_races add column if not exists going_dirt text;
alter table public.upcoming_races add column if not exists cushion_value numeric(4, 1);
alter table public.upcoming_races add column if not exists moisture numeric(5, 1);
alter table public.upcoming_races add column if not exists is_scratched boolean;
alter table public.upcoming_races add column if not exists jockey_code text;
alter table public.upcoming_races add column if not exists prev_impost numeric(4, 1);
alter table public.upcoming_races add column if not exists layoff_starts integer;
alter table public.upcoming_races add column if not exists layoff_places integer;
alter table public.race_entries add column if not exists impost numeric(4, 1);

comment on column public.upcoming_races.interval is 'レース間隔。連闘、中1週、中2週、中3週、休み明け。';
comment on column public.upcoming_races.ride_streak is '乗り替わりと継続回数。テン乗り、継続2戦目、3〜4戦目、5戦目以上。';
comment on column public.upcoming_races.prev_speed_index is '前走のスピード指数。';
comment on column public.upcoming_races.body_weight is '発走約60分前の速報馬体重（kg）。未発表・計量不能・出走取消は NULL。race_entries の確定馬体重とは別。';
comment on column public.upcoming_races.body_weight_diff is '速報馬体重の前走比（kg）。プラスが増、マイナスが減。初出走・前走海外・計量不能は NULL。';
comment on column public.upcoming_races.going_turf is '当日の芝馬場。未発表は NULL。';
comment on column public.upcoming_races.going_dirt is '当日のダート馬場。未発表は NULL。';
comment on column public.upcoming_races.cushion_value is '芝のクッション値。JRA-VAN の速報には含まれないため、未取得のあいだは NULL。';
comment on column public.upcoming_races.moisture is 'ダートの含水率（%）。速報に含まれないあいだは NULL。';
comment on column public.upcoming_races.is_scratched is '出走取消・競走除外。未発表は NULL、取消は true。';
comment on column public.upcoming_races.prev_impost is '前走の斤量（kg）。無いときは NULL。';
comment on column public.upcoming_races.layoff_starts is '過去の休み明け出走数。';
comment on column public.upcoming_races.layoff_places is '過去の休み明け複勝内の回数。';
comment on column public.race_entries.impost is '確定成績の斤量（kg）。速報では上書きしない。';

alter table public.upcoming_races enable row level security;

drop policy if exists "public can read upcoming races" on public.upcoming_races;
create policy "public can read upcoming races"
  on public.upcoming_races
  for select
  to anon, authenticated
  using (true);

grant select on table public.upcoming_races to anon, authenticated;
grant select, insert, update, delete on table public.upcoming_races to service_role;

create index if not exists upcoming_races_race_id_idx on public.upcoming_races (race_id);
create index if not exists upcoming_races_race_horse_idx on public.upcoming_races (race_id, horse_number);

-- デモ出馬表は入れない。本番の RA/SE は import_jravan.py が upcoming_races に upsert する。
