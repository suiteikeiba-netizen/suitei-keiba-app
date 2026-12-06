-- 旧形式（フルスナップショット payload->'analysis' を持たない）の推奨印ログを削除するクリーンアップSQL
-- 2026-12-06 13:30 時点など、新AI勝率統合前・ロック機能導入前の不完全なログが
-- 推奨印に混ざるのを防ぐため、Supabase SQL Editor で一度実行してください。

delete from public.ai_mark_logs
where kind = 'marks'
  and (
    payload is null
    or not (payload ? 'analysis')
    or payload->'analysis' is null
  );
