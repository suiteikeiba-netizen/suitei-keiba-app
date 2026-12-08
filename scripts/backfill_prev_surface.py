# -*- coding: utf-8 -*-
r"""JRA-VAN 過去10年履歴（ml/data/raw_race_entries.parquet）から各出走の直前走馬場種別
（prev_surface: 芝 / ダート / 障害）を正確に算出し、Supabase の race_entries テーブルへ
高速バッチ更新するバックフィルスクリプト。

前提:
  先に Supabase の SQL Editor で supabase/race_entries_prev_surface.sql を実行し、
  race_entries.prev_surface 列を追加しておくこと。

実行例:
  ml\.venv\Scripts\python.exe scripts/backfill_prev_surface.py --dry-run
  ml\.venv\Scripts\python.exe scripts/backfill_prev_surface.py
"""

from __future__ import annotations

import argparse
import json
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from pathlib import Path

import pandas as pd

# Force IPv4 (same as export_stakes_data.py)
_orig_getaddrinfo = socket.getaddrinfo


def _ipv4_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    return _orig_getaddrinfo(host, port, socket.AF_INET, type, proto, flags)


socket.getaddrinfo = _ipv4_getaddrinfo

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / ".env.local"
PARQUET_PATH = ROOT / "ml" / "data" / "raw_race_entries.parquet"
VALID_SURFACES = {"芝", "ダート", "障害"}
PATCH_BATCH_SIZE = 150


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    if not ENV_PATH.exists():
        return env
    for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        k, v = text.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def canonical_surface(raw: object) -> str | None:
    s = str(raw or "").strip()
    if s in VALID_SURFACES:
        return s
    if s.startswith("芝"):
        return "芝"
    if s.startswith("ダ"):
        return "ダート"
    if s.startswith("障"):
        return "障害"
    return None


def compute_prev_surface_from_parquet(parquet_path: Path) -> dict[str, str]:
    """ローカル JRA-VAN 10年履歴（blood_id 単位）から id -> prev_surface マップを作る。"""
    df = pd.read_parquet(parquet_path, columns=["id", "date", "horse", "blood_id", "surface"])
    df = df.dropna(subset=["id", "date", "surface"]).copy()
    df["id"] = df["id"].astype(str).str.strip()
    df["date"] = df["date"].astype(str).str.slice(0, 10)
    df["surface"] = df["surface"].map(canonical_surface)
    df = df.dropna(subset=["surface"])
    df = df.drop_duplicates(subset=["id"], keep="last")
    df = df.sort_values(["date", "id"], kind="mergesort").reset_index(drop=True)

    blood = df["blood_id"].fillna("").astype(str).str.strip()
    horse = df["horse"].fillna("").astype(str).str.strip()
    group_key = blood.where(blood != "", horse)
    df["prev_surface"] = df.groupby(group_key, sort=False)["surface"].shift(1)

    valid = df[df["prev_surface"].isin(VALID_SURFACES)]
    return dict(zip(valid["id"].tolist(), valid["prev_surface"].tolist()))


def check_column_exists(url: str, key: str) -> bool:
    req = urllib.request.Request(
        f"{url}/rest/v1/race_entries?select=id,prev_surface&limit=1",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            resp.read()
        return True
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")
        if exc.code == 400 and ("prev_surface" in body or "42703" in body):
            return False
        raise


def fetch_db_rows(url: str, key: str, include_prev_surface: bool) -> list[dict]:
    """Supabase の race_entries 全行を四半期チャンク並列で取得する。"""
    current_year = date.today().year
    start_year = 2016
    chunks: list[tuple[str, str]] = []
    for y in range(start_year, current_year + 1):
        chunks.extend(
            [
                (f"{y}-01-01", f"{y}-03-31"),
                (f"{y}-04-01", f"{y}-06-30"),
                (f"{y}-07-01", f"{y}-09-30"),
                (f"{y}-10-01", f"{y}-12-31"),
            ]
        )

    cols = "id,date,horse,surface,prev_surface" if include_prev_surface else "id,date,horse,surface"

    def fetch_one(span: tuple[str, str]) -> list[dict]:
        d1, d2 = span
        out: list[dict] = []
        offset = 0
        while True:
            req_url = (
                f"{url}/rest/v1/race_entries?"
                f"select={cols}"
                f"&date=gte.{d1}&date=lte.{d2}"
                f"&order=id.asc&limit=1000&offset={offset}"
            )
            req = urllib.request.Request(
                req_url,
                headers={"apikey": key, "Authorization": f"Bearer {key}"},
            )
            for attempt in range(4):
                try:
                    with urllib.request.urlopen(req, timeout=30) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                    break
                except Exception:
                    if attempt == 3:
                        raise
                    time.sleep(0.8 * (attempt + 1))
            out.extend(data)
            if len(data) < 1000:
                break
            offset += 1000
        return out

    all_rows: list[dict] = []
    with ThreadPoolExecutor(max_workers=6) as ex:
        for part in ex.map(fetch_one, chunks):
            all_rows.extend(part)
    return all_rows


def patch_batch(url: str, key: str, surface_val: str, ids: list[str]) -> int:
    quoted_ids = ",".join(urllib.parse.quote(i, safe="-") for i in ids)
    endpoint = f"{url}/rest/v1/race_entries?id=in.({quoted_ids})"
    payload = json.dumps({"prev_surface": surface_val}, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=payload,
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        },
        method="PATCH",
    )
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                resp.read()
            return len(ids)
        except Exception:
            if attempt == 3:
                raise
            time.sleep(1.0 * (attempt + 1))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill race_entries.prev_surface from JRA-VAN 10yr history")
    parser.add_argument("--dry-run", action="store_true", help="Compute and inspect coverage without writing to DB")
    parser.add_argument("--workers", type=int, default=8, help="Parallel PATCH workers (default 8)")
    args = parser.parse_args()

    env = load_env()
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        print("ERROR: Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local", file=sys.stderr)
        return 1

    if not PARQUET_PATH.exists():
        print(f"ERROR: Local JRA-VAN history parquet not found: {PARQUET_PATH}", file=sys.stderr)
        return 1

    t0 = time.time()
    print(f"Loading local JRA-VAN history from {PARQUET_PATH.name} ...")
    parquet_prev = compute_prev_surface_from_parquet(PARQUET_PATH)
    print(f"Computed prev_surface for {len(parquet_prev):,} JRA-VAN entries in {time.time() - t0:.2f}s")

    has_col = check_column_exists(url, key)
    if not has_col:
        print(
            "NOTE: race_entries.prev_surface column does NOT exist in Supabase yet.\n"
            "      Please run supabase/race_entries_prev_surface.sql in Supabase SQL Editor first."
        )
        if not args.dry_run:
            return 2

    t1 = time.time()
    print("Fetching existing race_entries from Supabase ...")
    db_rows = fetch_db_rows(url, key, include_prev_surface=has_col)
    print(f"Fetched {len(db_rows):,} DB rows in {time.time() - t1:.2f}s")

    # Fallback horse-level history from DB itself for any row not present in parquet
    by_horse: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    for r in db_rows:
        horse = str(r.get("horse") or "").strip()
        surf = canonical_surface(r.get("surface"))
        d = str(r.get("date") or "")[:10]
        rid = str(r.get("id") or "").strip()
        if horse and surf and d and rid:
            by_horse[horse].append((d, rid, surf))

    db_fallback_prev: dict[str, str] = {}
    for starts in by_horse.values():
        starts.sort()
        prev_s: str | None = None
        for _d, rid, surf in starts:
            if prev_s is not None:
                db_fallback_prev[rid] = prev_s
            prev_s = surf

    matched_parquet = 0
    matched_fallback = 0
    already_set = 0
    no_prev = 0
    to_update: dict[str, list[str]] = defaultdict(list)

    for r in db_rows:
        rid = str(r.get("id") or "").strip()
        cur = canonical_surface(r.get("prev_surface")) if has_col else None
        expected = parquet_prev.get(rid)
        if expected is not None:
            matched_parquet += 1
        else:
            expected = db_fallback_prev.get(rid)
            if expected is not None:
                matched_fallback += 1
            else:
                no_prev += 1
                continue

        if cur == expected:
            already_set += 1
            continue
        to_update[expected].append(rid)

    total_updates = sum(len(v) for v in to_update.values())
    print(
        f"Coverage summary: total_db={len(db_rows):,}, "
        f"from_parquet={matched_parquet:,}, from_db_fallback={matched_fallback:,}, "
        f"no_prev(debut/first)={no_prev:,}, already_synced={already_set:,}, "
        f"to_update={total_updates:,}"
    )
    for s_val, ids in sorted(to_update.items()):
        print(f"  -> {s_val}: {len(ids):,} rows")

    if args.dry_run:
        print("Dry run complete. No rows written.")
        return 0

    if total_updates == 0:
        print("All rows already up to date.")
        return 0

    tasks: list[tuple[str, list[str]]] = []
    for s_val, ids in to_update.items():
        for i in range(0, len(ids), PATCH_BATCH_SIZE):
            tasks.append((s_val, ids[i : i + PATCH_BATCH_SIZE]))

    t2 = time.time()
    done = 0
    print(f"Updating {total_updates:,} rows across {len(tasks):,} batches (workers={args.workers}) ...")
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futures = [ex.submit(patch_batch, url, key, s_val, batch) for s_val, batch in tasks]
        for idx, fut in enumerate(as_completed(futures), start=1):
            done += fut.result()
            if idx % 100 == 0 or idx == len(tasks):
                elapsed = time.time() - t2
                rate = done / max(elapsed, 0.1)
                print(f"  Progress: {done:,} / {total_updates:,} rows ({idx}/{len(tasks)} batches, {rate:.0f} rows/s)")

    print(f"Backfill completed: {done:,} rows updated in {time.time() - t2:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
