"""非破壊保護付き・Supabase 自動クリーンアップ（自動パージ）スクリプト。

【絶対保護対象（1件たりとも削除厳禁）】
- race_entries / race_payouts / ai_model_runs / blog_posts / race_comments / クッション値DB（本スクリプトの対象外）
- ai_mark_logs の確定印ログ (kind='marks') ・注目馬10選ログ (kind='top10') ・現行ウォーム索引 (id='warm|index-v2-csi15')
- プレ稼働レコード (2026-12-12 〜 2026-12-13)
- 本番統計・買い目・印確定レコード (ROI_STATS_START = '2026-12-19' 以降すべて永久保護)
- upcoming_races の直近2開催週分（継続表示フォールバック保護）

使用例:
  python scripts/cleanup_db.py --dry-run
  python scripts/cleanup_db.py
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / ".env.local"

# 絶対保護定義（ホワイトリスト）
ALLOWED_CLEANUP_TABLES = frozenset(
    {
        "ai_mark_logs",
        "upcoming_races",
        "ai_race_predictions",
        "ai_horse_predictions",
    }
)
PROTECTED_MARK_LOG_KINDS = frozenset({"marks", "top10"})
ACTIVE_CARD_CACHE_KIND = "card-cache-v2-csi15"
ACTIVE_WARMUP_INDEX_ID = "warm|index-v2-csi15"

PROTECTED_PRELAUNCH_DATES = frozenset({"2026-12-12", "2026-12-13"})
ROI_STATS_START = "2026-12-19"
TICKET_START = "2026-12-19"
PRODUCTION_PROTECT_FROM = min(ROI_STATS_START, TICKET_START)

DEFAULT_RETENTION_DAYS = 30
DEFAULT_CACHE_RETENTION_DAYS = 14
RECENT_MEETING_DAYS_TO_KEEP = 4  # 最新2開催週（土日×2＝4開催日）を常時保持
RECENT_MEETING_SPAN_DAYS = 14
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def load_env(path: Path = ENV_PATH) -> dict[str, str]:
    env: dict[str, str] = {}
    if path.exists():
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            env[key] = value
    for key in (
        "NEXT_PUBLIC_SUPABASE_URL",
        "SUPABASE_SERVICE_ROLE_KEY",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ):
        if os.environ.get(key):
            env[key] = os.environ[key]
    return env


def resolve_supabase_credentials(env: dict[str, str], *, require_service_role: bool) -> tuple[str, str]:
    url = (env.get("NEXT_PUBLIC_SUPABASE_URL") or "").strip().rstrip("/")
    service_key = (env.get("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    anon_key = (env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or "").strip()
    if not url:
        raise RuntimeError("NEXT_PUBLIC_SUPABASE_URL が設定されていません。")
    if require_service_role:
        if not service_key:
            raise RuntimeError("削除実行には SUPABASE_SERVICE_ROLE_KEY が必要です。")
        return url, service_key
    key = service_key or anon_key
    if not key:
        raise RuntimeError("Supabase API キーが設定されていません。")
    return url, key


def rest_get_all(url: str, key: str, table: str, select: str, extra_query: str = "") -> list[dict[str, Any]]:
    if table not in ALLOWED_CLEANUP_TABLES:
        raise RuntimeError(f"許可されていないテーブルへの参照を遮断しました: {table}")
    rows: list[dict[str, Any]] = []
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    page_size = 1000
    for offset in range(0, 100_000, page_size):
        sep = f"&{extra_query}" if extra_query else ""
        endpoint = f"{url}/rest/v1/{table}?select={urllib.parse.quote(select, safe=',')}{sep}&limit={page_size}&offset={offset}"
        req = urllib.request.Request(endpoint, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                chunk = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"GET {table} 失敗 ({err.code}): {detail}") from err
        if not isinstance(chunk, list):
            break
        rows.extend(chunk)
        if len(chunk) < page_size:
            break
    return rows


def rest_delete_by_keys(
    url: str,
    key: str,
    table: str,
    pk_column: str,
    pk_values: list[str],
    chunk_size: int = 80,
) -> int:
    if table not in ALLOWED_CLEANUP_TABLES:
        raise RuntimeError(f"許可されていないテーブルへの削除を遮断しました: {table}")
    if not pk_values:
        return 0
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Prefer": "return=minimal",
    }
    deleted = 0
    for start in range(0, len(pk_values), chunk_size):
        batch = pk_values[start : start + chunk_size]
        encoded = ",".join(urllib.parse.quote(str(val), safe="") for val in batch)
        endpoint = f"{url}/rest/v1/{table}?{pk_column}=in.({encoded})"
        req = urllib.request.Request(endpoint, method="DELETE", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30):
                deleted += len(batch)
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"DELETE {table} 失敗 ({err.code}): {detail}") from err
    return deleted


def is_protected_date(race_date: str) -> bool:
    if not race_date or not ISO_DATE_RE.match(race_date):
        return True
    if race_date in PROTECTED_PRELAUNCH_DATES:
        return True
    if race_date >= PRODUCTION_PROTECT_FROM:
        return True
    return False


def extract_race_date(value: Any) -> str:
    text = str(value or "").strip()
    head = text[:10]
    return head if ISO_DATE_RE.match(head) else ""


def is_legacy_dead_mark_cache(row_id: str, kind: str) -> bool:
    if kind in PROTECTED_MARK_LOG_KINDS:
        return False
    if kind == "warmup":
        return row_id != ACTIVE_WARMUP_INDEX_ID
    if kind == "card-cache":
        return True
    if kind.startswith("card-cache") and kind != ACTIVE_CARD_CACHE_KIND:
        return True
    return False


def compute_recent_protected_dates(dates: set[str]) -> set[str]:
    valid = sorted(d for d in dates if ISO_DATE_RE.match(d))
    if not valid:
        return set()
    keep = set(valid[-RECENT_MEETING_DAYS_TO_KEEP:])
    latest = date.fromisoformat(valid[-1])
    span_floor = (latest - timedelta(days=RECENT_MEETING_SPAN_DAYS)).isoformat()
    for d in valid:
        if d >= span_floor:
            keep.add(d)
    return keep


def audit_and_select_candidates(
    url: str,
    key: str,
    today: date,
    retention_days: int = DEFAULT_RETENTION_DAYS,
    cache_retention_days: int = DEFAULT_CACHE_RETENTION_DAYS,
) -> dict[str, Any]:
    cutoff_30d = (today - timedelta(days=retention_days)).isoformat()
    cutoff_cache = (today - timedelta(days=cache_retention_days)).isoformat()

    # 1. ai_mark_logs（旧死キャッシュ ＋ 期限切れ一時キャッシュのみ。marks / top10 / 現行warm索引は絶対保護）
    mark_rows = rest_get_all(url, key, "ai_mark_logs", "id,kind,race_date,frozen_at")
    mark_delete_ids: list[str] = []
    mark_legacy_count = 0
    mark_expired_cache_count = 0
    mark_protected_count = 0
    for row in mark_rows:
        row_id = str(row.get("id") or "")
        kind = str(row.get("kind") or "")
        race_date = extract_race_date(row.get("race_date"))
        if not row_id:
            continue
        if kind in PROTECTED_MARK_LOG_KINDS or row_id == ACTIVE_WARMUP_INDEX_ID:
            mark_protected_count += 1
            continue
        if is_legacy_dead_mark_cache(row_id, kind):
            mark_delete_ids.append(row_id)
            mark_legacy_count += 1
            continue
        if kind == ACTIVE_CARD_CACHE_KIND and race_date and race_date < cutoff_cache and not is_protected_date(race_date):
            mark_delete_ids.append(row_id)
            mark_expired_cache_count += 1
            continue
        mark_protected_count += 1

    # 2. upcoming_races（30日経過 かつ 最新2開催週外 かつ 保護日付外のみ）
    upcoming_rows = rest_get_all(url, key, "upcoming_races", "id,race_id")
    upcoming_dates = {extract_race_date(r.get("race_id")) for r in upcoming_rows}
    recent_upcoming_keep = compute_recent_protected_dates(upcoming_dates)
    upcoming_delete_ids: list[str] = []
    upcoming_protected_count = 0
    for row in upcoming_rows:
        row_id = str(row.get("id") or "")
        race_date = extract_race_date(row.get("race_id"))
        if not row_id or not race_date:
            upcoming_protected_count += 1
            continue
        if is_protected_date(race_date) or race_date in recent_upcoming_keep or race_date >= cutoff_30d:
            upcoming_protected_count += 1
            continue
        upcoming_delete_ids.append(row_id)

    # 3. ai_race_predictions（30日経過 かつ 保護日付外のみ）
    race_pred_rows = rest_get_all(url, key, "ai_race_predictions", "race_id,race_date")
    race_pred_delete_ids: list[str] = []
    race_pred_protected_count = 0
    for row in race_pred_rows:
        race_id = str(row.get("race_id") or "")
        race_date = extract_race_date(row.get("race_date"))
        if not race_id or not race_date or is_protected_date(race_date) or race_date >= cutoff_30d:
            race_pred_protected_count += 1
            continue
        race_pred_delete_ids.append(race_id)

    # 4. ai_horse_predictions（30日経過 かつ 保護日付外のみ）
    horse_pred_rows = rest_get_all(url, key, "ai_horse_predictions", "id,race_date")
    horse_pred_delete_ids: list[str] = []
    horse_pred_protected_count = 0
    for row in horse_pred_rows:
        row_id = str(row.get("id") or "")
        race_date = extract_race_date(row.get("race_date"))
        if not row_id or not race_date or is_protected_date(race_date) or race_date >= cutoff_30d:
            horse_pred_protected_count += 1
            continue
        horse_pred_delete_ids.append(row_id)

    # 最終ホワイトリスト防衛アサーション（保護対象が1件でも混入していれば即中止）
    violations: list[str] = []
    mark_by_id = {str(r.get("id") or ""): r for r in mark_rows}
    for row_id in mark_delete_ids:
        r = mark_by_id.get(row_id, {})
        kind = str(r.get("kind") or "")
        if kind in PROTECTED_MARK_LOG_KINDS or row_id == ACTIVE_WARMUP_INDEX_ID:
            violations.append(f"ai_mark_logs 保護行混入: {row_id} ({kind})")

    up_by_id = {str(r.get("id") or ""): r for r in upcoming_rows}
    for row_id in upcoming_delete_ids:
        r = up_by_id.get(row_id, {})
        d = extract_race_date(r.get("race_id"))
        if is_protected_date(d) or d in recent_upcoming_keep:
            violations.append(f"upcoming_races 保護日混入: {row_id} ({d})")

    rp_by_id = {str(r.get("race_id") or ""): r for r in race_pred_rows}
    for race_id in race_pred_delete_ids:
        r = rp_by_id.get(race_id, {})
        d = extract_race_date(r.get("race_date"))
        if is_protected_date(d):
            violations.append(f"ai_race_predictions 保護日混入: {race_id} ({d})")

    hp_by_id = {str(r.get("id") or ""): r for r in horse_pred_rows}
    for row_id in horse_pred_delete_ids:
        r = hp_by_id.get(row_id, {})
        d = extract_race_date(r.get("race_date"))
        if is_protected_date(d):
            violations.append(f"ai_horse_predictions 保護日混入: {row_id} ({d})")

    if violations:
        raise RuntimeError("保護対象データへの誤削除を検知したため処理を緊急停止しました: " + " ／ ".join(violations[:5]))

    return {
        "today": today.isoformat(),
        "cutoff_30d": cutoff_30d,
        "cutoff_cache": cutoff_cache,
        "recent_upcoming_keep": sorted(recent_upcoming_keep),
        "protected_violations": 0,
        "tables": {
            "ai_mark_logs": {
                "total": len(mark_rows),
                "protected": mark_protected_count,
                "delete_ids": mark_delete_ids,
                "legacy_dead_cache": mark_legacy_count,
                "expired_active_cache": mark_expired_cache_count,
            },
            "upcoming_races": {
                "total": len(upcoming_rows),
                "protected": upcoming_protected_count,
                "delete_ids": upcoming_delete_ids,
            },
            "ai_race_predictions": {
                "total": len(race_pred_rows),
                "protected": race_pred_protected_count,
                "delete_ids": race_pred_delete_ids,
            },
            "ai_horse_predictions": {
                "total": len(horse_pred_rows),
                "protected": horse_pred_protected_count,
                "delete_ids": horse_pred_delete_ids,
            },
        },
    }


def run_cleanup(
    env: dict[str, str] | None = None,
    *,
    dry_run: bool = False,
    today: date | None = None,
    retention_days: int = DEFAULT_RETENTION_DAYS,
    cache_retention_days: int = DEFAULT_CACHE_RETENTION_DAYS,
) -> dict[str, Any]:
    resolved_env = env if env is not None else load_env()
    url, key = resolve_supabase_credentials(resolved_env, require_service_role=not dry_run)
    ref_today = today or date.today()
    plan = audit_and_select_candidates(
        url,
        key,
        today=ref_today,
        retention_days=retention_days,
        cache_retention_days=cache_retention_days,
    )

    mode_label = "DRY-RUN（削除実行なし）" if dry_run else "本番クリーンアップ実行"
    print(f"【DB自動クリーンアップ: {mode_label}】")
    print(f"・基準日: {plan['today']} ／ 30日保持境界: {plan['cutoff_30d']} ／ キャッシュ保持境界: {plan['cutoff_cache']}")
    print(f"・絶対保護対象: race_entries(全件) ／ クッション値DB ／ プレ稼働(2026-12-12〜12-13) ／ 本番統計({PRODUCTION_PROTECT_FROM}以降永久保護)")
    print(f"・upcoming_races 直近開催保護日: {', '.join(plan['recent_upcoming_keep']) or 'なし'}")
    print(f"・保護対象データ該当件数（誤削除チェック）: {plan['protected_violations']}件")

    deleted_summary: dict[str, int] = {}
    pk_map = {
        "ai_mark_logs": "id",
        "upcoming_races": "id",
        "ai_race_predictions": "race_id",
        "ai_horse_predictions": "id",
    }

    for table, info in plan["tables"].items():
        ids: list[str] = info["delete_ids"]
        extra = ""
        if table == "ai_mark_logs":
            extra = f"（旧死キャッシュ: {info['legacy_dead_cache']}件 ／ 期限切れ一時キャッシュ: {info['expired_active_cache']}件）"
        if dry_run:
            deleted_summary[table] = 0
            print(
                f"・{table}: 総数 {info['total']}件 ／ 保護 {info['protected']}件 ／ 削除予定 {len(ids)}件 {extra}"
            )
        else:
            removed = rest_delete_by_keys(url, key, table, pk_map[table], ids)
            deleted_summary[table] = removed
            print(
                f"・{table}: 総数 {info['total']}件 ／ 保護 {info['protected']}件 ／ 削除完了 {removed}件 {extra}"
            )

    plan["deleted"] = deleted_summary
    return plan


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="非破壊保護付き・Supabase 自動クリーンアップ")
    parser.add_argument("--dry-run", action="store_true", help="削除せずに対象件数と保護検証結果のみ出力する")
    parser.add_argument(
        "--retention-days",
        type=int,
        default=DEFAULT_RETENTION_DAYS,
        help="upcoming_races / AI予測ログの保持日数（既定: 30日）",
    )
    parser.add_argument(
        "--cache-retention-days",
        type=int,
        default=DEFAULT_CACHE_RETENTION_DAYS,
        help="ai_mark_logs 現行一時キャッシュの保持日数（既定: 14日）",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    run_cleanup(
        dry_run=args.dry_run,
        retention_days=max(14, args.retention_days),
        cache_retention_days=max(7, args.cache_retention_days),
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"DB自動クリーンアップエラー: {error}", file=sys.stderr)
        raise SystemExit(1)
