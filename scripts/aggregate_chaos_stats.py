import urllib.request
import urllib.parse
import json
import time
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

def load_env():
    env = {}
    p = ROOT / ".env.local"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env

def main():
    env = load_env()
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = env.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("SUPABASE_SECRET_KEY") or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    if not url or not key:
        print("Missing Supabase credentials in .env.local")
        return 1

    venues = ["東京", "中山", "京都", "阪神", "中京", "新潟", "福島", "小倉", "札幌", "函館"]
    v_param = urllib.parse.quote(",".join(venues))

    year_ranges = [
        ("2021-12-01", "2022-07-01"),
        ("2022-07-01", "2023-01-01"),
        ("2023-01-01", "2023-07-01"),
        ("2023-07-01", "2024-01-01"),
        ("2024-01-01", "2024-07-01"),
        ("2024-07-01", "2025-01-01"),
        ("2025-01-01", "2025-07-01"),
        ("2025-07-01", "2026-01-01"),
        ("2026-01-01", "2026-12-10"),
    ]

    print("Step 1: Fetching 5-year popularity=1 results...")
    fav_finish = {}  # race_id -> finish
    for start, end in year_ranges:
        offset = 0
        while True:
            req_url = f"{url}/rest/v1/race_entries?select=id,finish&venue=in.({v_param})&popularity=eq.1&date=gte.{start}&date=lt.{end}&order=date.asc&offset={offset}&limit=1000"
            req = urllib.request.Request(req_url, headers={"apikey": key, "Authorization": f"Bearer {key}"})
            with urllib.request.urlopen(req) as res:
                rows = json.loads(res.read().decode("utf-8"))
                for r in rows:
                    rid = r["id"].rsplit("-", 1)[0]
                    fav_finish[rid] = r["finish"]
                if len(rows) < 1000:
                    break
                offset += 1000
    print(f"Loaded {len(fav_finish)} 1st-popularity records.")

    print("Step 2: Fetching 5-year winner payouts and race info...")
    class StatAccumulator:
        def __init__(self):
            self.total = 0
            self.fav_win = 0
            self.fav_place = 0
            self.payout_sum = 0
            self.high_payout = 0

        def add(self, fav_fin, win_payout):
            self.total += 1
            if fav_fin == 1:
                self.fav_win += 1
            if 1 <= fav_fin <= 3:
                self.fav_place += 1
            self.payout_sum += win_payout
            if win_payout >= 1500:
                self.high_payout += 1

        def to_dict(self):
            if self.total == 0:
                return None
            return {
                "totalRaces": self.total,
                "favWinRate": round(self.fav_win / self.total * 100, 1),
                "favPlaceRate": round(self.fav_place / self.total * 100, 1),
                "avgWinPayout": round(self.payout_sum / self.total),
                "highPayoutRate": round(self.high_payout / self.total * 100, 1),
            }

    course_stats = defaultdict(lambda: {
        "overall": StatAccumulator(),
        "small": StatAccumulator(),
        "medium": StatAccumulator(),
        "large": StatAccumulator(),
        "maiden": StatAccumulator(),
        "condition": StatAccumulator(),
        "open": StatAccumulator(),
    })

    nationwide = {
        "overall": StatAccumulator(),
        "small": StatAccumulator(),
        "medium": StatAccumulator(),
        "large": StatAccumulator(),
        "turf": StatAccumulator(),
        "dirt": StatAccumulator(),
        "jump": StatAccumulator(),
    }

    matched_count = 0
    for start, end in year_ranges:
        offset = 0
        while True:
            req_url = f"{url}/rest/v1/race_entries?select=id,venue,surface,distance,race_class,field_size,popularity,win_payout&venue=in.({v_param})&finish=eq.1&date=gte.{start}&date=lt.{end}&order=date.asc&offset={offset}&limit=1000"
            req = urllib.request.Request(req_url, headers={"apikey": key, "Authorization": f"Bearer {key}"})
            with urllib.request.urlopen(req) as res:
                rows = json.loads(res.read().decode("utf-8"))
                for r in rows:
                    rid = r["id"].rsplit("-", 1)[0]
                    if rid not in fav_finish:
                        continue
                    matched_count += 1
                    ff = fav_finish[rid]
                    payout = r.get("win_payout") or 0
                    venue = r["venue"].strip()
                    surface = r["surface"].strip()
                    dist = r["distance"]
                    fs = r.get("field_size") or 14
                    cls = (r.get("race_class") or "").strip()

                    c_key = f"{venue}_{surface}_{dist}"
                    cs = course_stats[c_key]

                    cs["overall"].add(ff, payout)
                    nationwide["overall"].add(ff, payout)

                    # field size
                    if fs <= 10:
                        cs["small"].add(ff, payout)
                        nationwide["small"].add(ff, payout)
                    elif fs <= 14:
                        cs["medium"].add(ff, payout)
                        nationwide["medium"].add(ff, payout)
                    else:
                        cs["large"].add(ff, payout)
                        nationwide["large"].add(ff, payout)

                    # surface
                    if surface == "芝":
                        nationwide["turf"].add(ff, payout)
                    elif surface == "ダート":
                        nationwide["dirt"].add(ff, payout)
                    else:
                        nationwide["jump"].add(ff, payout)

                    # class
                    if cls in ("新馬", "未勝利"):
                        cs["maiden"].add(ff, payout)
                    elif cls in ("1勝", "2勝", "3勝"):
                        cs["condition"].add(ff, payout)
                    else:
                        cs["open"].add(ff, payout)

                if len(rows) < 1000:
                    break
                offset += 1000

    print(f"Matched and aggregated {matched_count} races across {len(course_stats)} courses.")

    output_data = {
        "updatedAt": "2026-12-05",
        "nationwide": {
            "overall": nationwide["overall"].to_dict(),
            "small": nationwide["small"].to_dict(),
            "medium": nationwide["medium"].to_dict(),
            "large": nationwide["large"].to_dict(),
            "turf": nationwide["turf"].to_dict(),
            "dirt": nationwide["dirt"].to_dict(),
            "jump": nationwide["jump"].to_dict(),
        },
        "courses": {},
    }

    for c_key, cs in sorted(course_stats.items()):
        ov = cs["overall"].to_dict()
        if not ov:
            continue
        output_data["courses"][c_key] = {
            "overall": ov,
            "small": cs["small"].to_dict(),
            "medium": cs["medium"].to_dict(),
            "large": cs["large"].to_dict(),
            "maiden": cs["maiden"].to_dict(),
            "condition": cs["condition"].to_dict(),
            "open": cs["open"].to_dict(),
        }

    dest = ROOT / "src" / "lib" / "course-chaos-stats.json"
    dest.write_text(json.dumps(output_data, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Successfully generated {dest} ({len(output_data['courses'])} courses, {dest.stat().st_size} bytes).")

    # Print summary of a few courses
    for sample_key in ["東京_芝_2400", "中山_ダート_1200", "福島_芝_1200", "中京_ダート_1800", "京都_芝_1600"]:
        if sample_key in output_data["courses"]:
            print(sample_key, output_data["courses"][sample_key]["overall"])

    return 0

if __name__ == "__main__":
    raise SystemExit(main())
