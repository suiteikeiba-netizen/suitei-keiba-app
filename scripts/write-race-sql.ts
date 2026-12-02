import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { races } from "../src/lib/races"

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
  "date",
  "race_name",
  "horse",
  "venue",
  "surface",
  "distance",
  "direction",
  "loop",
  "course_code",
  "meeting_day",
  "race_class",
  "field_size",
  "sire",
  "sire_line",
  "broodmare_sire",
  "broodmare_sire_line",
  "farm",
  "sex",
  "age",
  "body_weight",
  "weight_diff",
  "prev_finish",
  "finish_time_sec",
  "best_course_time_sec",
  "best_course_going",
  "prev_margin_sec",
  "prev_margin_label",
  "distance_change",
  "interval",
  "speed_index",
  "jockey",
  "jockey_change",
  "ride_streak",
  "trainer",
  "center",
  "owner",
  "gate",
  "running_style",
  "popularity",
  "track_condition",
  "cushion",
  "first_3f",
  "last_3f",
  "lap_type",
  "pci",
  "pci3",
  "rpci",
  "finish",
  "win_odds",
  "place_odds",
  "win_payout",
  "place_payout",
]

const values = races.map((row) => {
  const winPayout = row.finish === 1 ? Math.round(row.winOdds * 100) : 0
  const placePayout = row.finish <= 3 ? Math.round(row.placeOdds * 100) : 0
  const cells = [
    quote(row.id),
    quote(row.date),
    quote(row.raceName),
    quote(row.horse),
    quote(row.venue),
    quote(row.surface),
    String(row.distance),
    quote(row.direction),
    text(row.loop),
    quote(row.courseCode),
    String(row.meetingDay),
    quote(row.raceClass),
    String(row.fieldSize),
    quote(row.sire),
    quote(row.sireLine),
    quote(row.broodmareSire),
    quote(row.broodmareSireLine),
    quote(row.farm),
    quote(row.sex),
    String(row.age),
    String(row.bodyWeight),
    String(row.weightDiff),
    num(row.prevFinish),
    num(row.finishTimeSec),
    num(row.bestCourseTimeSec),
    text(row.bestCourseGoing),
    num(row.prevMarginSec),
    text(row.prevMarginLabel),
    quote(row.distanceChange),
    quote(row.interval),
    num(row.speedIndex),
    quote(row.jockey),
    quote(row.jockeyChange),
    quote(row.rideStreak),
    quote(row.trainer),
    quote(row.center),
    quote(row.owner),
    String(row.gate),
    quote(row.runningStyle),
    String(row.popularity),
    quote(row.trackCondition),
    num(row.cushion),
    String(row.first3f),
    String(row.last3f),
    quote(row.lapType),
    num(row.pci),
    num(row.pci3),
    num(row.rpci),
    String(row.finish),
    String(row.winOdds),
    String(row.placeOdds),
    String(winPayout),
    String(placePayout),
  ]
  return `  (${cells.join(", ")})`
})

const sql = `-- 翠蹄 race_entries
-- Supabase の SQL Editor にこのファイルをすべて貼り付けて Run してください。
-- 1行が1頭の出走です。再実行するとテーブルを作り直し、初期の150走を入れ直します。
-- 本物のデータを追加したあとに再実行すると、そのデータも消えます。

drop table if exists public.race_entries;

create table public.race_entries (
  id text primary key,
  date date not null,
  race_name text not null,
  horse text not null,
  venue text not null,
  surface text not null,
  distance integer not null,
  direction text not null,
  loop text,
  course_code text not null,
  meeting_day integer not null,
  race_class text not null,
  field_size integer not null,
  sire text not null,
  sire_line text not null,
  broodmare_sire text not null,
  broodmare_sire_line text not null,
  farm text not null,
  sex text not null,
  age integer not null,
  body_weight integer not null,
  weight_diff integer not null,
  prev_finish integer,
  finish_time_sec numeric(6, 1),
  best_course_time_sec numeric(6, 1),
  best_course_going text,
  prev_margin_sec numeric(4, 1),
  prev_margin_label text,
  distance_change text not null,
  interval text not null,
  speed_index integer,
  jockey text not null,
  jockey_change text not null,
  ride_streak text not null,
  trainer text not null,
  center text not null,
  owner text not null,
  gate integer not null,
  running_style text not null,
  popularity integer not null,
  track_condition text not null,
  cushion numeric(4, 1),
  first_3f numeric(5, 1) not null,
  last_3f numeric(5, 1) not null,
  lap_type text not null,
  pci numeric(4, 1),
  pci3 numeric(4, 1),
  rpci numeric(4, 1),
  finish integer not null,
  win_odds numeric(8, 1) not null,
  place_odds numeric(8, 1) not null,
  win_payout integer not null,
  place_payout integer not null
);

comment on table public.race_entries is '出走単位の競馬データ。1行が1頭のレース結果。';
comment on column public.race_entries.win_odds is '単勝オッズ。1着の払戻倍率。';
comment on column public.race_entries.place_odds is '複勝オッズ。3着以内の払戻倍率。着外は0。';
comment on column public.race_entries.win_payout is '単勝配当（円）。1着以外は0。100円あたり。';
comment on column public.race_entries.place_payout is '複勝配当（円）。3着以内以外は0。100円あたり。';
comment on column public.race_entries.finish_time_sec is 'このレースの走破タイム（秒）。';
comment on column public.race_entries.best_course_time_sec is '同競馬場・同種別・同距離の持ちタイム（秒）。';
comment on column public.race_entries.best_course_going is '持ちタイムを出したときの馬場状態。';
comment on column public.race_entries.prev_margin_sec is '前走の着差（秒）。勝ち・負けは prev_finish と組み合わせる。';
comment on column public.race_entries.prev_margin_label is '前走着差の表示。例: +0.2秒(1馬身)、ハナ、0.1秒差。';
comment on column public.race_entries.pci is '各馬PCI。TARGET frontier JV の計算式。';
comment on column public.race_entries.pci3 is 'そのレースの1〜3着馬PCIの平均。';
comment on column public.race_entries.rpci is 'レース全体の走破タイムと上がり3Fから出したPCI。';
comment on column public.race_entries.interval is 'レース間隔。連闘、中1週、中2週、中3週、休み明け。';
comment on column public.race_entries.speed_index is '基準タイムとの差を距離換算した独自スピード指数。基準付近が70前後。';
comment on column public.race_entries.jockey_change is 'テン乗りならあり、継続騎乗ならなし。';
comment on column public.race_entries.ride_streak is '乗り替わりと継続回数。テン乗り、継続2戦目、3〜4戦目、5戦目以上。';

create index race_entries_date_idx on public.race_entries (date);
create index race_entries_date_id_idx on public.race_entries (date, id);
create index race_entries_course_idx on public.race_entries (venue, surface, distance);
create index race_entries_jockey_idx on public.race_entries (jockey);
create index race_entries_trainer_idx on public.race_entries (trainer);
create index race_entries_sire_idx on public.race_entries (sire);
create index race_entries_popularity_idx on public.race_entries (popularity);
create index race_entries_finish_idx on public.race_entries (finish);

alter table public.race_entries enable row level security;

create policy "public can read race entries"
  on public.race_entries
  for select
  to anon, authenticated
  using (true);

grant select on table public.race_entries to anon, authenticated;

insert into public.race_entries (${columns.join(", ")})
values
${values.join(",\n")};
`

const target = resolve("supabase/race_entries.sql")
mkdirSync(dirname(target), { recursive: true })
writeFileSync(target, sql, "utf8")

const updates = races
  .map((row) => {
    const cells = [
      quote(row.id),
      num(row.finishTimeSec),
      num(row.bestCourseTimeSec),
      text(row.bestCourseGoing),
      num(row.prevMarginSec),
      text(row.prevMarginLabel),
      num(row.pci),
      num(row.pci3),
      num(row.rpci),
    ]
    return `  (${cells.join(", ")})`
  })
  .join(",\n")

const alter = `-- 既存の race_entries を消さずに、持ちタイム・前走着差・PCI の列をまとめて足します。
-- Supabase の SQL Editor にこのファイルを貼って Run してください。
-- すでに列がある場合は何もしません。id が R001 からの初期150走だけ、値を上書きします。

alter table public.race_entries add column if not exists finish_time_sec numeric(6, 1);
alter table public.race_entries add column if not exists best_course_time_sec numeric(6, 1);
alter table public.race_entries add column if not exists best_course_going text;
alter table public.race_entries add column if not exists prev_margin_sec numeric(4, 1);
alter table public.race_entries add column if not exists prev_margin_label text;
alter table public.race_entries add column if not exists pci numeric(4, 1);
alter table public.race_entries add column if not exists pci3 numeric(4, 1);
alter table public.race_entries add column if not exists rpci numeric(4, 1);

comment on column public.race_entries.finish_time_sec is 'このレースの走破タイム（秒）。';
comment on column public.race_entries.best_course_time_sec is '同競馬場・同種別・同距離の持ちタイム（秒）。';
comment on column public.race_entries.best_course_going is '持ちタイムを出したときの馬場状態。';
comment on column public.race_entries.prev_margin_sec is '前走の着差（秒）。勝ち・負けは prev_finish と組み合わせる。';
comment on column public.race_entries.prev_margin_label is '前走着差の表示。例: +0.2秒(1馬身)、ハナ、0.1秒差。';
comment on column public.race_entries.pci is '各馬PCI。TARGET frontier JV の計算式。';
comment on column public.race_entries.pci3 is 'そのレースの1〜3着馬PCIの平均。';
comment on column public.race_entries.rpci is 'レース全体の走破タイムと上がり3Fから出したPCI。';

update public.race_entries as target
set
  finish_time_sec = source.finish_time_sec,
  best_course_time_sec = source.best_course_time_sec,
  best_course_going = source.best_course_going,
  prev_margin_sec = source.prev_margin_sec,
  prev_margin_label = source.prev_margin_label,
  pci = source.pci,
  pci3 = source.pci3,
  rpci = source.rpci
from (
  values
${updates}
) as source(id, finish_time_sec, best_course_time_sec, best_course_going, prev_margin_sec, prev_margin_label, pci, pci3, rpci)
where target.id = source.id;
`

const alterTarget = resolve("supabase/race_entries_time_columns.sql")
writeFileSync(alterTarget, alter, "utf8")

const formUpdates = races
  .map((row) => {
    const cells = [quote(row.id), num(row.speedIndex), quote(row.rideStreak), quote(row.jockeyChange)]
    return `  (${cells.join(", ")})`
  })
  .join(",\n")

const form = `-- 既存の race_entries を消さずに、スピード指数と継続回数の列を足します。
-- レース間隔は既存の interval 列です。
-- Supabase の SQL Editor にこのファイルを貼って Run してください。
-- すでに列がある場合は追加を飛ばします。id が R001 からの初期150走だけ、値を上書きします。

alter table public.race_entries add column if not exists speed_index integer;
alter table public.race_entries add column if not exists ride_streak text;

comment on column public.race_entries.interval is 'レース間隔。連闘、中1週、中2週、中3週、休み明け。';
comment on column public.race_entries.speed_index is '基準タイムとの差を距離換算した独自スピード指数。基準付近が70前後。';
comment on column public.race_entries.jockey_change is 'テン乗りならあり、継続騎乗ならなし。';
comment on column public.race_entries.ride_streak is '乗り替わりと継続回数。テン乗り、継続2戦目、3〜4戦目、5戦目以上。';

update public.race_entries as target
set
  speed_index = source.speed_index,
  ride_streak = source.ride_streak,
  jockey_change = source.jockey_change
from (
  values
${formUpdates}
) as source(id, speed_index, ride_streak, jockey_change)
where target.id = source.id;
`

const formTarget = resolve("supabase/race_entries_speed_streak.sql")
writeFileSync(formTarget, form, "utf8")
console.log(`wrote ${races.length} rows to ${target}`)
console.log(`wrote alter to ${alterTarget}`)
console.log(`wrote form columns to ${formTarget}`)
