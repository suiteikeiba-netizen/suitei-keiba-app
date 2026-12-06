"""
Supabase の race_entries から JRA10場・確定成績を月単位並列でローカル Parquet へエクスポートする。
読み取り専用（DB・既存データは一切変更しない）。
"""

from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
ML_DIR = Path(__file__).resolve().parent
DATA_DIR = ML_DIR / "data"
ENV_PATH = ROOT / ".env.local"

JRA_VENUES = ("札幌", "函館", "福島", "新潟", "東京", "中山", "中京", "京都", "阪神", "小倉")

SELECT_COLUMNS = [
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


def load_env(path: Path = ENV_PATH) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        raise FileNotFoundError(f".env.local が見つかりません: {path}")
    for line in path.read_text(encoding="utf-8").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        k, v = text.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def month_spans(start_year: int = 2016, start_month: int = 12) -> list[tuple[str, str]]:
    from datetime import date

    today = date.today()
    spans: list[tuple[str, str]] = []
    y, m = start_year, start_month
    while (y, m) <= (today.year, today.month):
        start = f"{y:04d}-{m:02d}-01"
        ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
        end = f"{ny:04d}-{nm:02d}-01"
        spans.append((start, end))
        y, m = ny, nm
    return spans


def fetch_month(url: str, key: str, start: str, end: str) -> list[dict]:
    cols = ",".join(SELECT_COLUMNS)
    v_in = urllib.parse.quote("(" + ",".join(JRA_VENUES) + ")")
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    rows: list[dict] = []
    offset = 0
    while True:
        path = (
            f"{url}/rest/v1/race_entries?select={cols}"
            f"&venue=in.{v_in}&date=gte.{start}&date=lt.{end}"
            f"&finish=gt.0&order=id.asc&limit=1000&offset={offset}"
        )
        for attempt in range(3):
            try:
                req = urllib.request.Request(path, headers=headers)
                with urllib.request.urlopen(req, timeout=30) as resp:
                    chunk = json.loads(resp.read().decode("utf-8"))
                break
            except Exception as err:
                if attempt == 2:
                    raise RuntimeError(f"{start}..{end} offset={offset} 取得失敗: {err}") from err
                time.sleep(0.5 * (attempt + 1))
        rows.extend(chunk)
        if len(chunk) < 1000:
            break
        offset += 1000
    return rows


def main() -> int:
    t0 = time.time()
    env = load_env()
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = env.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
    if not url or not key:
        raise RuntimeError("Supabase URL/Key が .env.local にありません。")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    spans = month_spans(2016, 12)
    print(f"JRA10場データのエクスポート開始: {len(spans)} ヶ月分 ({spans[0][0]} 〜)")

    all_rows: list[dict] = []
    with ThreadPoolExecutor(max_workers=6) as ex:
        for idx, (sp, rows) in enumerate(zip(spans, ex.map(lambda s: fetch_month(url, key, s[0], s[1]), spans)), start=1):
            all_rows.extend(rows)
            if idx % 12 == 0 or idx == len(spans):
                print(f"  進捗 {idx}/{len(spans)} ヶ月完了 (累計 {len(all_rows):,} 行)")

    df = pd.DataFrame(all_rows)
    if df.empty:
        raise RuntimeError("取得できた行が 0 件でした。")

    # デモ行と重複IDの排除
    before = len(df)
    df = df[~df["id"].astype(str).str.match(r"^(R\d{3}|JVTEST)", na=False)]
    df = df.drop_duplicates(subset=["id"], keep="last").reset_index(drop=True)
    print(f"除外・重複整理: {before:,} -> {len(df):,} 行")

    out_path = DATA_DIR / "raw_race_entries.parquet"
    df.to_parquet(out_path, index=False)
    print(f"保存完了: {out_path} ({out_path.stat().st_size / 1024 / 1024:.2f} MB, {time.time() - t0:.1f}s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
