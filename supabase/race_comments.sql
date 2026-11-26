-- 重賞レース限定の予想・情報交換掲示板。
-- Supabase の SQL Editor にこのファイルを貼って Run してください。
-- 画面は race_id（出走表と同じ `YYYY-MM-DD|競馬場|レース番号`）ごとに読み書きします。

create table if not exists public.race_comments (
  id uuid primary key default gen_random_uuid(),
  race_id text not null,
  res_number integer not null default 0,
  nickname text not null,
  honmei_horse text,
  comment text not null,
  likes integer not null default 0,
  created_at timestamptz not null default now(),
  constraint race_comments_nickname_len check (char_length(nickname) between 1 and 16),
  constraint race_comments_comment_len check (char_length(comment) between 1 and 500),
  constraint race_comments_likes_nonnegative check (likes >= 0)
);

create unique index if not exists race_comments_race_res_idx
  on public.race_comments (race_id, res_number);

create index if not exists race_comments_race_created_idx
  on public.race_comments (race_id, created_at);

comment on table public.race_comments is '重賞レースの予想・情報交換。res_number はレースごとの通し番号。';

create or replace function public.assign_race_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_no integer;
begin
  if new.nickname is null or char_length(btrim(new.nickname)) = 0 then
    raise exception 'ニックネームを入力してください';
  end if;
  new.nickname := btrim(new.nickname);
  new.comment := btrim(new.comment);
  if new.honmei_horse is not null then
    new.honmei_horse := nullif(btrim(new.honmei_horse), '');
  end if;
  if new.comment ~ '(死ね|氏ね|殺す|殺せ|バカ|馬鹿|アホ|クソ|くそ|基地外|きちがい|うざい|ウザい)' then
    raise exception '使用できない言葉が含まれています';
  end if;
  if exists (
    select 1
    from public.race_comments
    where nickname = new.nickname
      and created_at > now() - interval '10 seconds'
  ) then
    raise exception '連続投稿は10秒あけてください';
  end if;

  perform pg_advisory_xact_lock(hashtext(new.race_id));
  select coalesce(max(res_number), 0) + 1
    into next_no
  from public.race_comments
  where race_id = new.race_id;
  new.res_number := next_no;
  new.likes := 0;
  return new;
end;
$$;

drop trigger if exists race_comments_before_insert on public.race_comments;
create trigger race_comments_before_insert
  before insert on public.race_comments
  for each row
  execute function public.assign_race_comment();

create or replace function public.like_race_comment(comment_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  next_likes integer;
begin
  update public.race_comments
  set likes = likes + 1
  where id = comment_id
  returning likes into next_likes;
  if next_likes is null then
    raise exception '投稿が見つかりません';
  end if;
  return next_likes;
end;
$$;

alter table public.race_comments enable row level security;

drop policy if exists "public can read race comments" on public.race_comments;
create policy "public can read race comments"
  on public.race_comments
  for select
  to anon, authenticated
  using (true);

drop policy if exists "public can insert race comments" on public.race_comments;
create policy "public can insert race comments"
  on public.race_comments
  for insert
  to anon, authenticated
  with check (true);

revoke all on table public.race_comments from anon, authenticated;
grant select, insert on table public.race_comments to anon, authenticated;
grant execute on function public.like_race_comment(uuid) to anon, authenticated;

alter table public.race_comments replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'race_comments'
    ) then
      alter publication supabase_realtime add table public.race_comments;
    end if;
  end if;
end $$;
