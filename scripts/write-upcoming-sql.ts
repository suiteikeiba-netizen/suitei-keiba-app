import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { SAMPLE_RACES } from "../src/lib/upcoming"

function quote(value: string) {
  return `'${value.replaceAll("'", "''")}'`
}

function num(value: number | null) {
  return value === null ? "null" : String(value)
}

function text(value: string | null) {
  return value === null ? "null" : quote(value)
}

const columns = [
  "id",
  "race_id",
  "race_label",
  "venue",
  "race_no",
  "surface",
  "distance",
  "direction",
  "track_condition",
  "gate",
  "horse_number",
  "horse",
  "sex",
  "age",
  "impost",
  "jockey",
  "trainer",
  "sire",
  "prev_finish",
  "running_style",
  "interval",
  "ride_streak",
  "prev_speed_index",
  "distance_change",
  "popularity",
  "win_odds",
  "best_course_time_sec",
  "best_course_going",
  "prev_margin_sec",
  "prev_margin_label",
]

const header = `-- 出走表・全頭評価用。race_entries は消しません。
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

create index if not exists upcoming_races_race_id_idx on public.upcoming_races (race_id);
create index if not exists upcoming_races_race_horse_idx on public.upcoming_races (race_id, horse_number);

-- デモ開催だけ入れ直す。他の race_id の出馬表は残します。
delete from public.upcoming_races
where race_id in ('sample-tokyo-11', 'sample-kyoto-11', 'sample-nakayama-11')
   or race_id like '2026-11-28|%'
   or race_id like '2026-11-29|%';
`

const inserts = SAMPLE_RACES.map((race) => {
  const values = race.horses.map((horse) => {
    const cells = [
      quote(`${race.id}-${horse.number}`),
      quote(race.id),
      quote(race.label),
      quote(race.venue),
      String(race.raceNo),
      quote(race.surface),
      String(race.distance),
      quote(race.direction),
      quote(race.trackCondition),
      String(horse.gate),
      String(horse.number),
      quote(horse.name),
      quote(horse.sex),
      String(horse.age),
      String(horse.impost),
      quote(horse.jockey),
      quote(horse.trainer),
      quote(horse.sire),
      num(horse.prevFinish),
      quote(horse.runningStyle),
      quote(horse.interval),
      quote(horse.rideStreak),
      num(horse.prevSpeedIndex),
      quote(horse.distanceChange),
      String(horse.popularity),
      String(horse.winOdds),
      num(horse.bestCourseTimeSec),
      text(horse.bestCourseGoing),
      num(horse.prevMarginSec),
      text(horse.prevMarginLabel),
    ]
    return `  (${cells.join(", ")})`
  })
  return `insert into public.upcoming_races (${columns.join(", ")}) values\n${values.join(",\n")};`
})

const target = resolve("supabase/upcoming_races.sql")
writeFileSync(target, `${header}\n${inserts.join("\n\n")}\n`, "utf8")
console.log(`${target} races=${SAMPLE_RACES.length} rows=${SAMPLE_RACES.reduce((sum, race) => sum + race.horses.length, 0)}`)
