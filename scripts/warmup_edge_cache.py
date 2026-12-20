"""開催日全レースの完成パック事前生成と高速記憶への一括流し込み。

【設計方針】
- 開催場ごとの事前完成は裏側で並列実行し、全36レースの一発表示データを先に作る。
- 画面と同じ問い合わせURLを並列巡回し、開いた瞬間に高速記憶から返す。
- 個別レースが失敗しても処理を中断せず、呼び出し元の取り込みを失敗扱いにしない。

使用例:
  python scripts/warmup_edge_cache.py --date 2026-12-12 --date 2026-12-13
  python scripts/warmup_edge_cache.py --skip-post --date 2026-12-12 --date 2026-12-13
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / ".env.local"
DEFAULT_SITE = "https://suitei-keiba.jp"
VERSION_JSON_PATH = ROOT / "src" / "data" / "card-live-cache-version.json"


def load_card_live_cache_version() -> str:
    raw = VERSION_JSON_PATH.read_text(encoding="utf-8")
    data = json.loads(raw)
    version = str(data.get("version", "")).strip()
    if not version:
        raise ValueError("card-live-cache-version.json の version が空です")
    return version


def resolve_site_url(env: dict[str, str]) -> str:
    for key in ("WARMUP_SITE_URL", "NEXT_PUBLIC_SITE_URL"):
        value = (env.get(key) or "").strip().rstrip("/")
        if value:
            return value
    return DEFAULT_SITE.rstrip("/")


CARD_LIVE_CACHE_VERSION = load_card_live_cache_version()
DEFAULT_CONCURRENCY = 12
MAX_CONCURRENCY = 18
POST_VENUE_CONCURRENCY = 2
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
        "BLOG_ADMIN_PASSWORD",
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY",
        "WARMUP_SITE_URL",
        "NEXT_PUBLIC_SITE_URL",
    ):
        if os.environ.get(key):
            env[key] = os.environ[key]
    return env


def http_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    timeout: int = 45,
) -> tuple[int, dict[str, str], Any, int]:
    req_headers = {"Accept": "application/json", "User-Agent": "suitei-edge-warmup/1.0"}
    if headers:
        req_headers.update(headers)
    data = b"{}" if method == "POST" else None
    if method == "POST":
        req_headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=req_headers)
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                body = json.loads(raw)
            except Exception:
                body = None
            return resp.status, resp_headers, body, elapsed_ms
    except urllib.error.HTTPError as err:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        resp_headers = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        return err.code, resp_headers, None, elapsed_ms
    except Exception:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return 0, {}, None, elapsed_ms


def discover_races_from_board(site: str, target_dates: set[str]) -> list[str]:
    url = f"{site}/api/card?part=board&lv={CARD_LIVE_CACHE_VERSION}"
    status, _, body, _ = http_json(url, timeout=45)
    if status != 200 or not isinstance(body, dict):
        return []
    races = body.get("races")
    if not isinstance(races, list):
        return []
    ids: list[str] = []
    seen: set[str] = set()
    for race in races:
        if not isinstance(race, dict):
            continue
        rid = str(race.get("id") or "")
        if not rid or rid in seen:
            continue
        rdate = rid[:10]
        if target_dates and rdate not in target_dates:
            continue
        seen.add(rid)
        ids.append(rid)
    return ids


def warm_server_snapshots(site: str, dates: list[str], warmup_key: str) -> list[str]:
    rev = datetime.now().strftime("%Y%m%d%H%M%S")
    headers = {"x-warmup-key": warmup_key}
    collected_race_ids: list[str] = []
    seen: set[str] = set()
    warmed_any = False

    venue_jobs: list[tuple[str, str, str]] = []
    for target_date in dates:
        list_url = f"{site}/api/card?part=warmup&phase=list&date={urllib.parse.quote(target_date)}"
        status, _, body, ms = http_json(list_url, method="POST", headers=headers, timeout=45)
        if status != 200 or not isinstance(body, dict):
            print(f"・[POST list 失敗] {target_date} status={status} ({ms}ms)")
            continue
        meetings = body.get("meetings")
        venues = body.get("venues") or []
        if isinstance(meetings, list):
            for m in meetings:
                if isinstance(m, dict) and isinstance(m.get("raceIds"), list):
                    for rid in m["raceIds"]:
                        s = str(rid)
                        if s and s not in seen:
                            seen.add(s)
                            collected_race_ids.append(s)
        for venue in venues:
            venue_str = str(venue)
            encoded = urllib.parse.quote(venue_str)
            venue_url = f"{site}/api/card?part=warmup&phase=venue&date={urllib.parse.quote(target_date)}&venue={encoded}&rev={rev}"
            venue_jobs.append((target_date, venue_str, venue_url))

    def run_venue(job: tuple[str, str, str]) -> tuple[str, str, int, Any, int]:
        target_date, venue_str, venue_url = job
        v_status, _, v_body, v_ms = http_json(venue_url, method="POST", headers=headers, timeout=280)
        return target_date, venue_str, v_status, v_body, v_ms

    if venue_jobs:
        workers = max(1, min(POST_VENUE_CONCURRENCY, len(venue_jobs)))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(run_venue, job) for job in venue_jobs]
            for fut in as_completed(futures):
                target_date, venue_str, v_status, v_body, v_ms = fut.result()
                if v_status == 200 and isinstance(v_body, dict):
                    warmed_any = True
                    r_ids = v_body.get("raceIds") or []
                    for rid in r_ids:
                        s = str(rid)
                        if s and s not in seen:
                            seen.add(s)
                            collected_race_ids.append(s)
                    print(
                        f"・[POST venue 完了] {target_date} {venue_str}: "
                        f"{v_body.get('races', 0)}R (skip={v_body.get('skippedLocked', 0)} / stat={v_body.get('computedStat', 0)}) {v_ms}ms"
                    )
                else:
                    print(f"・[POST venue 失敗] {target_date} {venue_str} status={v_status} ({v_ms}ms)")

    if warmed_any:
        spot_url = f"{site}/api/card?part=warmup&phase=spotlight&rev={rev}"
        s_status, _, s_body, s_ms = http_json(spot_url, method="POST", headers=headers, timeout=240)
        if s_status == 200 and isinstance(s_body, dict):
            print(f"・[POST spotlight 完了] {s_body.get('days', 0)}日分 ({s_ms}ms)")
        else:
            print(f"・[POST spotlight 失敗] status={s_status} ({s_ms}ms)")

    return collected_race_ids


def _race_payload_complete(body: Any) -> bool:
    if not isinstance(body, dict):
        return False
    stat = body.get("statBoard")
    if not isinstance(stat, dict):
        return False
    baseline = stat.get("baseline")
    if not isinstance(baseline, dict):
        return False
    source = baseline.get("source")
    value = baseline.get("value")
    stat_ready = source == "skipped" or (
        value is not None and isinstance(value, (int, float))
    )
    return bool(body.get("race")) and stat_ready and body.get("partial") is not True


def _edge_header_summary(headers: dict[str, str]) -> tuple[str, str]:
    suitei = headers.get("x-suitei-edge-cache", "-")
    cf = headers.get("cf-cache-status", headers.get("CF-Cache-Status", "-"))
    return suitei, cf


def race_edge_warm_urls(site: str, race_id: str) -> tuple[str, str]:
    encoded = urllib.parse.quote(race_id, safe="")
    lv = CARD_LIVE_CACHE_VERSION
    fast_url = f"{site}/api/card?part=race&race={encoded}&fast=1&lv={lv}"
    stat_url = f"{site}/api/card?part=stat&race={encoded}&lv={lv}"
    return fast_url, stat_url


def warm_single_race_edge(site: str, race_id: str) -> dict[str, Any]:
    fast_url, stat_url = race_edge_warm_urls(site, race_id)

    r_status, r_headers, r_body, r_ms = http_json(fast_url, timeout=60)
    stat_status, stat_headers, _, stat_ms = http_json(stat_url, timeout=90)

    suitei_fast, cf_fast = _edge_header_summary(r_headers)
    suitei_stat, cf_stat = _edge_header_summary(stat_headers)

    has_race = isinstance(r_body, dict) and r_body.get("race") is not None
    complete = _race_payload_complete(r_body)
    return {
        "race_id": race_id,
        "race_status": r_status,
        "stat_status": stat_status,
        "race_cache": r_headers.get("x-vercel-cache", "-"),
        "race_cc": r_headers.get("cache-control", "-"),
        "race_ms": r_ms,
        "stat_ms": stat_ms,
        "suitei_fast": suitei_fast,
        "suitei_stat": suitei_stat,
        "cf_fast": cf_fast,
        "cf_stat": cf_stat,
        "has_race": has_race,
        "complete": complete,
    }


def run_warmup(
    *,
    site: str,
    dates: list[str],
    concurrency: int,
    skip_post: bool,
    dry_run: bool,
) -> dict[str, Any]:
    site = site.rstrip("/")
    workers = max(1, min(MAX_CONCURRENCY, concurrency))
    env = load_env()
    warmup_key = (env.get("BLOG_ADMIN_PASSWORD") or "").strip()
    target_dates = [d for d in dates if ISO_DATE_RE.match(d)]

    print(f"【全レース2段階キャッシュ ウォームアップ開始】")
    print(f"・対象サイト: {site} ／ 並列数: {workers} ／ 対象日: {', '.join(target_dates) if target_dates else '自動検出'}")

    race_ids: list[str] = []
    if not dry_run and not skip_post and warmup_key and target_dates:
        race_ids = warm_server_snapshots(site, target_dates, warmup_key)

    if not race_ids:
        race_ids = discover_races_from_board(site, set(target_dates))

    print(f"・Edge CDN 巡回対象レース数: {len(race_ids)}R")
    if dry_run:
        return {"races": len(race_ids), "results": []}

    # 共通エンドポイント（board / roi / spotlight）を先に温める
    for label, path in (
        ("board", f"/api/card?part=board&lv={CARD_LIVE_CACHE_VERSION}"),
        ("roi", f"/api/card?part=roi&lv={CARD_LIVE_CACHE_VERSION}"),
        ("spotlight", f"/api/card?part=spotlight&lv={CARD_LIVE_CACHE_VERSION}"),
    ):
        st, hdrs, _, ms = http_json(f"{site}{path}", timeout=60)
        suitei, cf = _edge_header_summary(hdrs)
        print(
            f"・[GET {label}] status={st} Suitei-Edge={suitei} CF={cf} "
            f"vercel-cache={hdrs.get('x-vercel-cache', '-')} ({ms}ms)"
        )

    results: list[dict[str, Any]] = []
    if race_ids:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(warm_single_race_edge, site, rid): rid for rid in race_ids}
            for fut in as_completed(futures):
                results.append(fut.result())

    results.sort(key=lambda item: item["race_id"])
    ok_race = sum(1 for r in results if r["race_status"] == 200 and r["has_race"])
    ok_complete = sum(1 for r in results if r["race_status"] == 200 and r.get("complete"))
    hit_race = sum(1 for r in results if r["race_cache"] == "HIT")
    hit_suitei_fast = sum(1 for r in results if r.get("suitei_fast") == "HIT")
    hit_suitei_stat = sum(1 for r in results if r.get("suitei_stat") == "HIT")
    avg_race_ms = int(sum(r["race_ms"] for r in results) / len(results)) if results else 0

    print(
        f"【Edge CDN ウォームアップ完了】対象 {len(results)}R×2 ／ "
        f"fast応答 成功 {ok_race}/{len(results)} ／ "
        f"全項目一発 {ok_complete}/{len(results)} ／ "
        f"Suitei-Edge-HIT fast={hit_suitei_fast} stat={hit_suitei_stat} "
        f"(vercel-HIT={hit_race}, fast平均{avg_race_ms}ms)"
    )
    return {
        "races": len(results),
        "ok_race": ok_race,
        "ok_complete": ok_complete,
        "hit_race": hit_race,
        "avg_race_ms": avg_race_ms,
        "results": results,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="全レース2段階キャッシュ＆Edge CDN 一括ウォームアップ")
    env = load_env()
    parser.add_argument("--site", default=resolve_site_url(env), help="対象本番URL")
    parser.add_argument("--date", action="append", default=[], help="対象開催日 YYYY-MM-DD（複数指定可）")
    parser.add_argument(
        "--concurrency",
        type=int,
        default=DEFAULT_CONCURRENCY,
        help="出走表の同時並列数（既定: 12、上限: 18）",
    )
    parser.add_argument("--skip-post", action="store_true", help="POST warmup をスキップして GET Edge 巡回のみ実行")
    parser.add_argument("--dry-run", action="store_true", help="対象レース数の確認のみ実行")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    run_warmup(
        site=args.site,
        dates=args.date,
        concurrency=args.concurrency,
        skip_post=args.skip_post,
        dry_run=args.dry_run,
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"ウォームアップ実行エラー（メイン処理は影響なし）: {error}", file=sys.stderr)
        raise SystemExit(0)
