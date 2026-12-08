# -*- coding: utf-8 -*-
"""JRA重賞の過去10年データを Supabase (race_entries) から抽出し、
public/data/stakes/<id>.json として軽量JSON出力するスクリプト。

実行例:
  python scripts/export_stakes_data.py
"""

from __future__ import annotations

import json
import re
import socket
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

# Force IPv4 (same as src/lib/supabase-server.ts)
_orig_getaddrinfo = socket.getaddrinfo


def _ipv4_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    return _orig_getaddrinfo(host, port, socket.AF_INET, type, proto, flags)


socket.getaddrinfo = _ipv4_getaddrinfo

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / ".env.local"
CATALOG_TS_PATH = ROOT / "src" / "lib" / "stakes-catalog.ts"
OUT_DIR = ROOT / "public" / "data" / "stakes"

STUB_RE = re.compile(r"^(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)(芝|ダート|障害)\d+")
COLUMNS = (
    "id,date,race_name,horse,finish,win_odds,place_odds,gate,running_style,"
    "popularity,prev_finish,weight_diff,jockey,jockey_change,sire,"
    "broodmare_sire,venue,surface,distance,interval,distance_change,ride_streak,prev_surface"
)
JRA_VENUES = "札幌,函館,福島,新潟,東京,中山,中京,京都,阪神,小倉"


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    if not ENV_PATH.exists():
        return env
    for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def parse_catalog_ts() -> list[dict]:
    """Parse STAKES_CATALOG entries from src/lib/stakes-catalog.ts."""
    text = CATALOG_TS_PATH.read_text(encoding="utf-8")
    pattern = re.compile(
        r'\{\s*'
        r'id:\s*"([^"]+)",\s*'
        r'name:\s*"([^"]+)",\s*'
        r'grade:\s*"([^"]+)",\s*'
        r'month:\s*(\d+),\s*'
        r'venue:\s*"([^"]+)",\s*'
        r'surface:\s*"([^"]+)",\s*'
        r'distance:\s*(\d+),\s*'
        r'aliases:\s*\[([^\]]+)\],?\s*'
        r'\}',
        re.MULTILINE,
    )
    items = []
    for m in pattern.finditer(text):
        aliases = re.findall(r'"([^"]+)"', m.group(8))
        items.append(
            {
                "id": m.group(1),
                "name": m.group(2),
                "grade": m.group(3),
                "month": int(m.group(4)),
                "venue": m.group(5),
                "surface": m.group(6),
                "distance": int(m.group(7)),
                "aliases": aliases,
            }
        )
    return items


def norm_key(name: str) -> str:
    return re.sub(r"\s+", "", name.strip())


def num_or_zero(val) -> float | int:
    if val is None or val == "":
        return 0
    try:
        f = float(val)
        return int(f) if f.is_integer() else round(f, 2)
    except (TypeError, ValueError):
        return 0


def opt_int(val):
    if val is None or val == "":
        return None
    try:
        return int(float(val))
    except (TypeError, ValueError):
        return None


def main() -> int:
    env = load_env()
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = (
        env.get("SUPABASE_SERVICE_ROLE_KEY")
        or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
        or env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
    )
    if not url or not key:
        print("Missing Supabase credentials in .env.local")
        return 1

    catalog = parse_catalog_ts()
    print(f"Loaded {len(catalog)} catalog items from {CATALOG_TS_PATH.name}")

    alias_to_id: dict[str, str] = {}
    for item in catalog:
        for alias in item["aliases"]:
            alias_to_id[norm_key(alias)] = item["id"]

    v_q = urllib.parse.quote(JRA_VENUES)
    c_q = urllib.parse.quote("重賞")
    shiba_q = urllib.parse.quote("芝")
    dirt_q = urllib.parse.quote("ダート")

    current_year = date.today().year
    start_year = current_year - 10  # 10 full years lookback (e.g., 2016..2026)

    import calendar

    chunks = []
    for y in range(start_year, current_year + 1):
        for m in range(1, 13):
            last_day = calendar.monthrange(y, m)[1]
            chunks.append((y, f"{y}-{m:02d}-01", f"{y}-{m:02d}-{last_day:02d}"))

    def fetch_chunk(args):
        y, d1, d2 = args
        rows = []
        offset = 0
        extra = f"&race_name=not.like.*{shiba_q}*&race_name=not.like.*{dirt_q}*" if y <= 2021 else ""
        while True:
            req_url = (
                f"{url}/rest/v1/race_entries?"
                f"select={COLUMNS}"
                f"&race_class=eq.{c_q}&venue=in.({v_q})"
                f"&date=gte.{d1}&date=lte.{d2}"
                f"&finish=gt.0"
                f"{extra}&limit=1000&offset={offset}"
            )
            req = urllib.request.Request(
                req_url,
                headers={"apikey": key, "Authorization": f"Bearer {key}"},
            )
            for attempt in range(5):
                try:
                    with urllib.request.urlopen(req, timeout=45) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                    break
                except Exception:
                    if attempt == 4:
                        raise
                    time.sleep(1.5 * (attempt + 1))
            for r in data:
                rn = str(r.get("race_name") or "").strip()
                if rn and not STUB_RE.match(rn):
                    rows.append(r)
            if len(data) < 1000:
                break
            offset += 1000
        return rows

    t0 = time.time()
    all_rows = []
    with ThreadPoolExecutor(max_workers=3) as ex:
        for part in ex.map(fetch_chunk, chunks):
            all_rows.extend(part)
    print(f"Fetched {len(all_rows)} rows across {start_year}-{current_year} in {time.time() - t0:.2f}s")

    grouped: dict[str, list[dict]] = defaultdict(list)
    unmatched: dict[str, int] = defaultdict(int)

    for r in all_rows:
        rn = str(r.get("race_name") or "").strip()
        cid = alias_to_id.get(norm_key(rn))
        if cid:
            grouped[cid].append(r)
        else:
            unmatched[rn] += 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Remove any stale JSON files not in catalog
    valid_files = {f"{item['id']}.json" for item in catalog}
    for existing in OUT_DIR.glob("*.json"):
        if existing.name not in valid_files:
            existing.unlink()

    total_bytes = 0
    zero_races = []
    for item in catalog:
        cid = item["id"]
        # Deduplicate by id and keep at most latest 10 editions (dates)
        by_id: dict[str, dict] = {}
        for r in grouped.get(cid, []):
            by_id[str(r.get("id") or "")] = r
        deduped = list(by_id.values())

        # Limit to latest 10 editions if >10 (e.g. 2016..2026 = 11 Decembers -> latest 10 years!)
        distinct_dates = sorted({str(r.get("date") or "")[:10] for r in deduped if r.get("date")})
        if len(distinct_dates) > 10:
            keep_dates = set(distinct_dates[-10:])
            deduped = [r for r in deduped if str(r.get("date") or "")[:10] in keep_dates]
            distinct_dates = sorted(keep_dates)

        deduped.sort(key=lambda r: (str(r.get("date") or ""), str(r.get("id") or "")))

        if not deduped:
            zero_races.append(cid)

        # Compact tuple encoding:
        # [id, date, horse, finish, winOdds, placeOdds, gate, runningStyle, popularity,
        #  prevFinish, weightDiff, jockey, jockeyChange, sire, broodmareSire,
        #  venue, surface, distance, interval, distanceChange, rideStreak, prevSurface]
        compact_rows = [
            [
                str(r.get("id") or ""),
                str(r.get("date") or "")[:10],
                str(r.get("horse") or "").strip(),
                int(num_or_zero(r.get("finish"))),
                num_or_zero(r.get("win_odds")),
                num_or_zero(r.get("place_odds")),
                int(num_or_zero(r.get("gate"))),
                str(r.get("running_style") or "").strip(),
                int(num_or_zero(r.get("popularity"))),
                opt_int(r.get("prev_finish")),
                int(num_or_zero(r.get("weight_diff"))),
                str(r.get("jockey") or "").strip(),
                str(r.get("jockey_change") or "").strip(),
                str(r.get("sire") or "").strip(),
                str(r.get("broodmare_sire") or "").strip(),
                str(r.get("venue") or "").strip(),
                str(r.get("surface") or "").strip(),
                int(num_or_zero(r.get("distance"))),
                str(r.get("interval") or "").strip(),
                str(r.get("distance_change") or "").strip(),
                str(r.get("ride_streak") or "").strip(),
                str(r.get("prev_surface") or "").strip(),
            ]
            for r in deduped
        ]

        payload = {
            "id": cid,
            "name": item["name"],
            "grade": item["grade"],
            "from": distinct_dates[0] if distinct_dates else "",
            "to": distinct_dates[-1] if distinct_dates else "",
            "editions": len(distinct_dates),
            "rows": compact_rows,
        }
        out_path = OUT_DIR / f"{cid}.json"
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        out_path.write_text(raw, encoding="utf-8")
        total_bytes += len(raw.encode("utf-8"))

    print(
        f"Exported {len(catalog)} JSON files to {OUT_DIR} "
        f"(total {total_bytes / 1024:.1f} KB, avg {total_bytes / max(1, len(catalog)) / 1024:.1f} KB/race)"
    )
    if zero_races:
        print("WARNING: races with 0 rows:", zero_races)
    if unmatched:
        print("Unmatched DB race_names (intentionally excluded or check):")
        for rn, cnt in sorted(unmatched.items()):
            print(f"  {rn}: {cnt} rows")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
