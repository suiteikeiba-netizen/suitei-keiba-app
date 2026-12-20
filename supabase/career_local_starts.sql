-- 翠蹄 成績表モーダル表示専用の地方競馬出走履歴テーブル
-- 評価・AI予測・回収率集計（race_entries）には一切使用しない表示専用テーブルです。
-- Supabase の SQL Editor で実行してください。

create table if not exists public.career_local_starts (
  id text primary key,
  date date not null,
  venue text not null,
  venue_code text not null,
  race_no integer not null,
  race_name text not null,
  grade_code text,
  horse text not null,
  surface text not null,
  distance integer not null,
  direction text not null,
  field_size integer,
  gate integer,
  horse_number integer,
  finish integer not null,
  popularity integer,
  finish_time_sec numeric(6, 1),
  time_diff_sec numeric(4, 1),
  jockey text,
  impost numeric(4, 1),
  body_weight integer,
  weight_diff integer,
  track_condition text,
  last_3f numeric(5, 1),
  opponent text
);

comment on table public.career_local_starts is '成績表モーダル表示専用の地方競馬（NAR）出走履歴。AI評価・統計には使用しない。';

create index if not exists career_local_starts_horse_date_idx
  on public.career_local_starts (horse, date desc);

create index if not exists career_local_starts_date_idx
  on public.career_local_starts (date desc);

alter table public.career_local_starts enable row level security;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'career_local_starts'
      and policyname = 'public can read career local starts'
  ) then
    create policy "public can read career local starts"
      on public.career_local_starts
      for select
      to anon, authenticated
      using (true);
  end if;
end $$;

grant select on table public.career_local_starts to anon, authenticated;
grant select, insert, update, delete on table public.career_local_starts to service_role;
