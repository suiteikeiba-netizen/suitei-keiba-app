-- 翠蹄ブログ。Supabase の SQL Editor でこのファイルをすべて実行する。
-- 公開記事の閲覧は anon キー。下書きは読ませない。
-- 作成・更新・削除は、サービスロールが無い本番でも管理画面から公開キーで書く。

create table if not exists public.blog_posts (
  slug text primary key,
  title text not null,
  excerpt text not null default '',
  category text not null check (category in ('stakes', 'review', 'guide', 'diary')),
  cover text not null default '',
  body jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.blog_posts enable row level security;

drop policy if exists blog_posts_public_read on public.blog_posts;
create policy blog_posts_public_read
  on public.blog_posts
  for select
  using (status = 'published');

grant select, insert, update, delete on public.blog_posts to anon, authenticated;

drop policy if exists blog_posts_public_insert on public.blog_posts;
create policy blog_posts_public_insert
  on public.blog_posts
  for insert
  to anon, authenticated
  with check (true);

drop policy if exists blog_posts_public_update on public.blog_posts;
create policy blog_posts_public_update
  on public.blog_posts
  for update
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists blog_posts_public_delete on public.blog_posts;
create policy blog_posts_public_delete
  on public.blog_posts
  for delete
  to anon, authenticated
  using (true);
