# -*- coding: utf-8 -*-
"""過去5年・中央10場の種牡馬／母父上位200頭を事前集計し、
public/data/pedigree/ に軽量レポートJSONを書き出す。

実行例:
  python scripts/export_pedigree_data.py
"""

from __future__ import annotations

import hashlib
import json
import socket
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, timedelta
from pathlib import Path

_orig_getaddrinfo = socket.getaddrinfo


def _ipv4_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    return _orig_getaddrinfo(host, port, socket.AF_INET, type, proto, flags)


socket.getaddrinfo = _ipv4_getaddrinfo

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / ".env.local"
OUT_DIR = ROOT / "public" / "data" / "pedigree"
TOP_N = 200
LOOKBACK_YEARS = 5
PAGE = 1000
WORKERS = 8

JRA_VENUES = ("札幌", "函館", "福島", "新潟", "東京", "中山", "中京", "京都", "阪神", "小倉")
JRA_SET = set(JRA_VENUES)
VENUE_CODE = {
    "01": "札幌", "1": "札幌",
    "02": "函館", "2": "函館",
    "03": "福島", "3": "福島",
    "04": "新潟", "4": "新潟",
    "05": "東京", "5": "東京",
    "06": "中山", "6": "中山",
    "07": "中京", "7": "中京",
    "08": "京都", "8": "京都",
    "09": "阪神", "9": "阪神",
    "10": "小倉",
}
COLUMNS = (
    "id,date,horse,finish,win_odds,place_odds,gate,running_style,popularity,race_class,"
    "prev_finish,weight_diff,jockey,jockey_change,sire,broodmare_sire,venue,surface,"
    "prev_surface,distance,interval,distance_change,ride_streak,track_condition"
)
RUNNING_STYLES = ("逃げ", "先行", "差し", "追込")
RACE_CLASSES = ("新馬", "未勝利", "1勝", "2勝", "3勝", "OP", "重賞")
TRACK_CONDS = ("良", "稍重", "重", "不良")
POP_KEYS = ("1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11+")
GATE_KEYS = ("1", "2", "3", "4", "5", "6", "7", "8")
PREV_KEYS = ("1", "2", "4", "6", "10")
WEIGHT_KEYS = ("m10", "m4", "even", "p4", "p10")
RIDE_KEYS = ("first", "second", "third_plus")
ROT_KEYS = ("tight", "w1", "w2_3", "w4_8", "layoff")
DIST_KEYS = ("longer_400", "longer_200", "same", "shorter_200", "shorter_400")
SURF_KEYS = ("turf_to_dirt", "dirt_to_turf", "turf_to_turf", "dirt_to_dirt")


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


def round1(value: float) -> float:
    return round(value + 1e-12, 1)


def empty_summary() -> dict:
    return {
        "starts": 0,
        "wins": 0,
        "seconds": 0,
        "thirds": 0,
        "outs": 0,
        "winRate": 0.0,
        "exactaRate": 0.0,
        "showRate": 0.0,
        "winRoi": 0.0,
        "placeRoi": 0.0,
        "avgWinPayout": 0.0,
        "avgPlacePayout": 0.0,
    }


def summarize(rows: list[dict]) -> dict:
    starts = len(rows)
    if starts == 0:
        return empty_summary()
    wins = seconds = thirds = 0
    win_return = place_return = 0.0
    for row in rows:
        finish = row["finish"]
        if finish == 1:
            wins += 1
            win_return += row["winOdds"] * 100
        elif finish == 2:
            seconds += 1
        elif finish == 3:
            thirds += 1
        if finish <= 3:
            place_return += row["placeOdds"] * 100
    top2 = wins + seconds
    top3 = top2 + thirds
    stake = starts * 100
    return {
        "starts": starts,
        "wins": wins,
        "seconds": seconds,
        "thirds": thirds,
        "outs": starts - top3,
        "winRate": round1((wins / starts) * 100),
        "exactaRate": round1((top2 / starts) * 100),
        "showRate": round1((top3 / starts) * 100),
        "winRoi": round1((win_return / stake) * 100),
        "placeRoi": round1((place_return / stake) * 100),
        "avgWinPayout": round1(win_return / wins) if wins else 0.0,
        "avgPlacePayout": round1(place_return / top3) if top3 else 0.0,
    }


def normalize_venue(raw: str) -> str:
    trimmed = (raw or "").strip()
    if trimmed in JRA_SET:
        return trimmed
    return VENUE_CODE.get(trimmed, "")


def normalize_surface(raw: str) -> str:
    value = (raw or "").strip()
    if value in ("芝", "ダート", "障害"):
        return value
    if "ダ" in value:
        return "ダート"
    if "障" in value:
        return "障害"
    if "芝" in value:
        return "芝"
    return value


def normalize_class(raw: str) -> str:
    value = (raw or "").strip()
    if not value:
        return ""
    if "新馬" in value or "メイクデビュー" in value:
        return "新馬"
    if "未勝利" in value or "未出走" in value:
        return "未勝利"
    if "1勝" in value or "500万" in value:
        return "1勝"
    if "2勝" in value or "1000万" in value:
        return "2勝"
    if "3勝" in value or "1600万" in value:
        return "3勝"
    if value in ("OP", "L") or "オープン" in value or "リステッド" in value:
        return "OP"
    if value == "重賞" or value.upper() in ("G1", "G2", "G3", "JG1", "JG2", "JG3"):
        return "重賞"
    return value


def style_key(raw: str) -> str:
    value = (raw or "").strip()
    return value if value in RUNNING_STYLES else "その他"


def pop_key(popularity: int) -> str:
    if 1 <= popularity <= 10:
        return str(popularity)
    if popularity > 10:
        return "11+"
    return ""


def prev_finish_key(finish) -> str:
    if finish is None:
        return ""
    try:
        value = int(finish)
    except (TypeError, ValueError):
        return ""
    if value <= 0:
        return ""
    if value == 1:
        return "1"
    if value <= 3:
        return "2"
    if value <= 5:
        return "4"
    if value <= 9:
        return "6"
    return "10"


def weight_key(diff: int) -> str:
    if diff <= -10:
        return "m10"
    if -8 <= diff <= -4:
        return "m4"
    if -2 <= diff <= 2:
        return "even"
    if 4 <= diff <= 8:
        return "p4"
    if diff >= 10:
        return "p10"
    return ""


def surface_change_key(prev: str, cur: str) -> str:
    if prev == "芝" and cur == "ダート":
        return "turf_to_dirt"
    if prev == "ダート" and cur == "芝":
        return "dirt_to_turf"
    if prev == "芝" and cur == "芝":
        return "turf_to_turf"
    if prev == "ダート" and cur == "ダート":
        return "dirt_to_dirt"
    return ""


def classify_features(rows: list[dict]) -> dict[str, dict]:
    """コース別と同じく interval / distanceChange / ride_streak の表記を優先する。"""
    ordered = sorted(rows, key=lambda r: (r["date"], r["id"]))
    horse_hist: dict[str, dict] = {}
    out: dict[str, dict] = {}
    for row in ordered:
        prev = horse_hist.get(row["horse"]) if row["horse"] else None
        rs = row.get("rideStreak") or ""
        jc = row.get("jockeyChange") or ""
        if rs == "テン乗り":
            ride = "first"
            next_count = 1
        elif rs == "継続2戦目":
            ride = "second"
            next_count = 2
        elif rs in ("3〜4戦目", "5戦目以上"):
            ride = "third_plus"
            next_count = 3
        elif jc == "あり":
            ride = "first"
            next_count = 1
        elif jc == "なし" and prev and prev["jockey"] == row["jockey"]:
            next_count = prev["count"] + 1
            ride = "third_plus" if next_count >= 3 else "second"
        else:
            ride = "first"
            next_count = 1

        interval = row.get("interval") or ""
        if interval == "連闘":
            rotation = "tight"
        elif interval == "中1週":
            rotation = "w1"
        elif interval in ("中2週", "中3週"):
            rotation = "w2_3"
        elif interval == "休み明け":
            rotation = "layoff"
        else:
            rotation = "w2_3"

        declared = row.get("distanceChange") or ""
        if declared == "距離延長":
            dist = "longer_200"
        elif declared == "距離短縮":
            dist = "shorter_200"
        else:
            dist = "same"

        out[row["id"]] = {"ride": ride, "rotation": rotation, "distChange": dist}
        if row["horse"]:
            horse_hist[row["horse"]] = {
                "date": row["date"],
                "distance": row["distance"],
                "jockey": row["jockey"],
                "count": next_count,
            }
    return out


def lines_from(rows: list[dict], keys: tuple[str, ...], key_of, label_of, append_unknown=False, keep_empty=False) -> list[dict]:
    buckets: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        key = key_of(row)
        if not key:
            continue
        buckets[key].append(row)
    ordered = list(keys)
    if append_unknown:
        for key in buckets:
            if key not in ordered:
                ordered.append(key)
    out = []
    for key in ordered:
        summary = summarize(buckets.get(key, []))
        if not keep_empty and summary["starts"] == 0:
            continue
        out.append({"key": key, "label": label_of(key), "summary": summary})
    return out


def year_lines(rows: list[dict], from_date: str, to_date: str) -> list[dict]:
    start = int(from_date[:4])
    end = int(to_date[:4])
    order = tuple(str(y) for y in range(end, start - 1, -1))
    return [
        line
        for line in lines_from(rows, order, lambda r: r["date"][:4], lambda k: f"{k}年")
        if line["summary"]["starts"] > 0
    ]


def distance_lines(rows: list[dict]) -> list[dict]:
    buckets: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        if not row["surface"] or not row["distance"]:
            continue
        key = f"{row['surface']}|{row['distance']}"
        buckets[key].append(row)
    out = []
    for key, list_rows in buckets.items():
        surface, distance = key.split("|")
        summary = summarize(list_rows)
        if summary["starts"] < 5:
            continue
        out.append({"key": key, "label": f"{surface}{distance}m", "summary": summary})
    out.sort(key=lambda line: (-line["summary"]["starts"], line["label"]))
    return out


def name_lines(rows: list[dict], field: str, limit: int = 15) -> list[dict]:
    buckets: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        name = (row.get(field) or "").strip()
        if not name or name == "不明":
            continue
        buckets[name].append(row)
    out = [
        {"key": name, "label": name, "summary": summarize(list_rows)}
        for name, list_rows in buckets.items()
    ]
    out.sort(key=lambda line: (-line["summary"]["starts"], -line["summary"]["wins"], line["label"]))
    return out[:limit]


def track_lines(rows: list[dict]) -> list[dict]:
    return lines_from(
        rows,
        TRACK_CONDS,
        lambda r: r["trackCondition"] if r["trackCondition"] in TRACK_CONDS else "",
        lambda k: k,
    )


def hot_score(summary: dict) -> float:
    return max(summary["winRoi"], summary["placeRoi"])


def missing_payout(summary: dict) -> bool:
    top3 = summary["wins"] + summary["seconds"] + summary["thirds"]
    return (summary["wins"] > 0 and summary["winRoi"] == 0) or (top3 > 0 and summary["placeRoi"] == 0)


def bias_lists(axes: list[tuple[str, list[dict]]], min_starts: int) -> tuple[list[dict], list[dict]]:
    pool = []
    for axis, lines in axes:
        for line in lines:
            if line["summary"]["starts"] < min_starts:
                continue
            pool.append({"axis": axis, "label": line["label"], "summary": line["summary"]})
    buys = [
        item
        for item in pool
        if item["summary"]["winRoi"] >= 100 or item["summary"]["placeRoi"] >= 100
    ]
    buys.sort(key=lambda item: (-hot_score(item["summary"]), -item["summary"]["starts"]))
    fades = [
        item
        for item in pool
        if not missing_payout(item["summary"])
        and item["summary"]["winRoi"] < 60
        and item["summary"]["placeRoi"] < 80
    ]
    fades.sort(
        key=lambda item: (
            item["summary"]["winRoi"] + item["summary"]["placeRoi"],
            -item["summary"]["starts"],
        )
    )
    return buys[:6], fades[:6]


def course_key(venue: str, surface: str, distance: int) -> str:
    return f"{venue}|{surface}|{distance}"


def build_slice(rows: list[dict], from_date: str, to_date: str, features: dict, min_starts: int, partner_field: str) -> dict:
    first = rows[0]
    gates = lines_from(rows, GATE_KEYS, lambda r: str(r["gate"]) if 1 <= r["gate"] <= 8 else "", lambda k: f"{k}枠")
    styles = [
        line
        for line in lines_from(rows, RUNNING_STYLES + ("その他",), lambda r: style_key(r["runningStyle"]), lambda k: k)
        if line["key"] != "その他" or line["summary"]["starts"] > 0
    ]
    popularities = lines_from(rows, POP_KEYS, lambda r: pop_key(r["popularity"]), lambda k: "11番人気以下" if k == "11+" else f"{k}番人気")
    classes = [
        line
        for line in lines_from(rows, RACE_CLASSES, lambda r: normalize_class(r["raceClass"]), lambda k: "OP（L含む）" if k == "OP" else k, True)
        if line["summary"]["starts"] > 0
    ]
    prev_finishes = lines_from(
        rows,
        PREV_KEYS,
        lambda r: prev_finish_key(r["prevFinish"]),
        lambda k: {
            "1": "前走 1着",
            "2": "前走 2〜3着",
            "4": "前走 4〜5着",
            "6": "前走 6〜9着",
            "10": "前走 10着以下",
        }[k],
    )
    weight_diffs = lines_from(
        rows,
        WEIGHT_KEYS,
        lambda r: weight_key(r["weightDiff"]),
        lambda k: {
            "m10": "大幅減（-10kg以下）",
            "m4": "減（-4kg〜-8kg）",
            "even": "増減なし（-2kg〜+2kg）",
            "p4": "増（+4kg〜+8kg）",
            "p10": "大幅増（+10kg以上）",
        }[k],
    )
    ride_streaks = lines_from(
        rows,
        RIDE_KEYS,
        lambda r: features.get(r["id"], {}).get("ride", "first"),
        lambda k: {
            "first": "テン乗り（初騎乗）",
            "second": "継続騎乗（連続2戦目）",
            "third_plus": "継続騎乗（連続3戦目以上）",
        }[k],
    )
    rotations = lines_from(
        rows,
        ROT_KEYS,
        lambda r: features.get(r["id"], {}).get("rotation", "w2_3"),
        lambda k: {
            "tight": "連闘",
            "w1": "中1週",
            "w2_3": "中2〜3週",
            "w4_8": "中4〜8週",
            "layoff": "中9週以上（休み明け）",
        }[k],
    )
    distance_changes = lines_from(
        rows,
        DIST_KEYS,
        lambda r: features.get(r["id"], {}).get("distChange", "same"),
        lambda k: {
            "longer_400": "距離延長（+400m以上）",
            "longer_200": "距離延長（+200m以上）",
            "same": "同距離",
            "shorter_200": "距離短縮（-200m以下）",
            "shorter_400": "距離短縮（-400m以下）",
        }[k],
    )
    surface_changes = lines_from(
        rows,
        SURF_KEYS,
        lambda r: surface_change_key(r["prevSurface"], r["surface"]),
        lambda k: {
            "turf_to_dirt": "芝→ダート",
            "dirt_to_turf": "ダート→芝",
            "turf_to_turf": "芝→芝",
            "dirt_to_dirt": "ダート→ダート",
        }[k],
    )
    turf_rows = [r for r in rows if r["surface"] == "芝"]
    dirt_rows = [r for r in rows if r["surface"] == "ダート"]
    track_conditions = {
        "all": track_lines(rows),
        "turf": track_lines(turf_rows),
        "dirt": track_lines(dirt_rows),
    }
    buys, fades = bias_lists(
        [
            ("乗り替わり", ride_streaks),
            ("ローテーション", rotations),
            ("距離変更", distance_changes),
            ("コース替わり", surface_changes),
            ("枠順", gates),
            ("脚質", styles),
            ("人気", popularities),
            ("前走着順", prev_finishes),
            ("馬体重", weight_diffs),
            ("馬場状態", track_conditions["all"]),
        ],
        min_starts,
    )
    # コース別は表示に必要な軸だけ残し、ニックス・年別は通算側で見る。
    return {
        "key": course_key(first["venue"], first["surface"], first["distance"]),
        "venue": first["venue"],
        "surface": first["surface"],
        "distance": first["distance"],
        "summary": summarize(rows),
        "years": [],
        "gates": gates,
        "styles": styles,
        "popularities": popularities,
        "classes": classes,
        "prevFinishes": prev_finishes,
        "weightDiffs": weight_diffs,
        "rideStreaks": ride_streaks,
        "rotations": rotations,
        "distanceChanges": distance_changes,
        "surfaceChanges": surface_changes,
        "trackConditions": track_conditions,
        "nicks": [],
        "jockeys": [],
        "buys": buys,
        "fades": fades,
    }


def build_report(kind: str, name: str, rows: list[dict], from_date: str, to_date: str) -> dict:
    partner_field = "broodmareSire" if kind == "sire" else "sire"
    features = classify_features(rows)
    venues = lines_from(rows, JRA_VENUES, lambda r: r["venue"], lambda k: k)
    distances = distance_lines(rows)
    gates = lines_from(rows, GATE_KEYS, lambda r: str(r["gate"]) if 1 <= r["gate"] <= 8 else "", lambda k: f"{k}枠")
    styles = [
        line
        for line in lines_from(rows, RUNNING_STYLES + ("その他",), lambda r: style_key(r["runningStyle"]), lambda k: k)
        if line["key"] != "その他" or line["summary"]["starts"] > 0
    ]
    popularities = lines_from(rows, POP_KEYS, lambda r: pop_key(r["popularity"]), lambda k: "11番人気以下" if k == "11+" else f"{k}番人気")
    classes = [
        line
        for line in lines_from(rows, RACE_CLASSES, lambda r: normalize_class(r["raceClass"]), lambda k: "OP（L含む）" if k == "OP" else k, True)
        if line["summary"]["starts"] > 0
    ]
    prev_finishes = lines_from(
        rows,
        PREV_KEYS,
        lambda r: prev_finish_key(r["prevFinish"]),
        lambda k: {
            "1": "前走 1着",
            "2": "前走 2〜3着",
            "4": "前走 4〜5着",
            "6": "前走 6〜9着",
            "10": "前走 10着以下",
        }[k],
    )
    weight_diffs = lines_from(
        rows,
        WEIGHT_KEYS,
        lambda r: weight_key(r["weightDiff"]),
        lambda k: {
            "m10": "大幅減（-10kg以下）",
            "m4": "減（-4kg〜-8kg）",
            "even": "増減なし（-2kg〜+2kg）",
            "p4": "増（+4kg〜+8kg）",
            "p10": "大幅増（+10kg以上）",
        }[k],
    )
    ride_streaks = lines_from(
        rows,
        RIDE_KEYS,
        lambda r: features.get(r["id"], {}).get("ride", "first"),
        lambda k: {
            "first": "テン乗り（初騎乗）",
            "second": "継続騎乗（連続2戦目）",
            "third_plus": "継続騎乗（連続3戦目以上）",
        }[k],
    )
    rotations = lines_from(
        rows,
        ROT_KEYS,
        lambda r: features.get(r["id"], {}).get("rotation", "w2_3"),
        lambda k: {
            "tight": "連闘",
            "w1": "中1週",
            "w2_3": "中2〜3週",
            "w4_8": "中4〜8週",
            "layoff": "中9週以上（休み明け）",
        }[k],
    )
    distance_changes = lines_from(
        rows,
        DIST_KEYS,
        lambda r: features.get(r["id"], {}).get("distChange", "same"),
        lambda k: {
            "longer_400": "距離延長（+400m以上）",
            "longer_200": "距離延長（+200m以上）",
            "same": "同距離",
            "shorter_200": "距離短縮（-200m以下）",
            "shorter_400": "距離短縮（-400m以下）",
        }[k],
    )
    surface_changes = lines_from(
        rows,
        SURF_KEYS,
        lambda r: surface_change_key(r["prevSurface"], r["surface"]),
        lambda k: {
            "turf_to_dirt": "芝→ダート",
            "dirt_to_turf": "ダート→芝",
            "turf_to_turf": "芝→芝",
            "dirt_to_dirt": "ダート→ダート",
        }[k],
    )
    turf_rows = [r for r in rows if r["surface"] == "芝"]
    dirt_rows = [r for r in rows if r["surface"] == "ダート"]
    track_conditions = {
        "all": track_lines(rows),
        "turf": track_lines(turf_rows),
        "dirt": track_lines(dirt_rows),
    }
    nicks = name_lines(rows, partner_field, 15)
    jockeys = name_lines(rows, "jockey", 15)
    buys, fades = bias_lists(
        [
            ("乗り替わり", ride_streaks),
            ("ローテーション", rotations),
            ("距離変更", distance_changes),
            ("コース替わり", surface_changes),
            ("競馬場", venues),
            ("距離", distances),
            ("枠順", gates),
            ("脚質", styles),
            ("人気", popularities),
            ("前走着順", prev_finishes),
            ("馬体重", weight_diffs),
            ("馬場状態", track_conditions["all"]),
        ],
        20,
    )
    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        if not row["venue"] or not row["surface"] or not row["distance"]:
            continue
        grouped[course_key(row["venue"], row["surface"], row["distance"])].append(row)
    courses = [
        build_slice(list_rows, from_date, to_date, features, 8, partner_field)
        for list_rows in grouped.values()
        if len(list_rows) >= 20
    ]
    courses.sort(key=lambda c: (-c["summary"]["starts"], c["key"]))
    courses = courses[:24]
    return {
        "kind": kind,
        "name": name,
        "from": from_date,
        "to": to_date,
        "summary": summarize(rows),
        "years": year_lines(rows, from_date, to_date),
        "venues": venues,
        "distances": distances,
        "gates": gates,
        "styles": styles,
        "popularities": popularities,
        "classes": classes,
        "prevFinishes": prev_finishes,
        "weightDiffs": weight_diffs,
        "rideStreaks": ride_streaks,
        "rotations": rotations,
        "distanceChanges": distance_changes,
        "surfaceChanges": surface_changes,
        "trackConditions": track_conditions,
        "nicks": nicks,
        "jockeys": jockeys,
        "buys": buys,
        "fades": fades,
        "courses": courses,
    }


def pedigree_id(kind: str, name: str) -> str:
    digest = hashlib.sha1(name.encode("utf-8")).hexdigest()[:10]
    return f"{kind}-{digest}"


def fetch_page(url: str, key: str, query: str) -> list[dict]:
    req = urllib.request.Request(
        f"{url}/rest/v1/race_entries?{query}",
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"},
    )
    last_error = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=40) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as error:  # noqa: BLE001
            last_error = error
            time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(str(last_error))


def quarter_bounds(year: int, quarter: int) -> tuple[str, str]:
    start_month = quarter * 3 + 1
    start = f"{year}{start_month:02d}01"
    end_month = start_month + 3
    if end_month > 12:
        end = f"{year + 1}0101"
    else:
        end = f"{year}{end_month:02d}01"
    return start, end


def scan_slice(url: str, key: str, start: str, end: str) -> list[dict]:
    rows: list[dict] = []
    cursor = start
    for page in range(80):
        op = "gte" if page == 0 else "gt"
        query = (
            f"select={COLUMNS}"
            f"&id={op}.{urllib.parse.quote(cursor)}"
            f"&id=lt.{urllib.parse.quote(end)}"
            f"&order=id.asc&limit={PAGE}"
        )
        chunk = fetch_page(url, key, query)
        if not chunk:
            break
        for raw in chunk:
            finish = raw.get("finish")
            try:
                finish_n = int(finish)
            except (TypeError, ValueError):
                continue
            if finish_n <= 0:
                continue
            venue = normalize_venue(str(raw.get("venue") or ""))
            if not venue:
                continue
            surface = normalize_surface(str(raw.get("surface") or ""))
            prev_surface = normalize_surface(str(raw.get("prev_surface") or ""))
            try:
                weight = int(float(raw.get("weight_diff") or 0))
            except (TypeError, ValueError):
                weight = 0
            if abs(weight) >= 100:
                weight = 3
            prev_finish = raw.get("prev_finish")
            try:
                prev_finish_n = int(prev_finish) if prev_finish not in (None, "") else None
            except (TypeError, ValueError):
                prev_finish_n = None
            rows.append(
                {
                    "id": str(raw.get("id") or ""),
                    "date": str(raw.get("date") or "")[:10],
                    "horse": str(raw.get("horse") or "").strip(),
                    "finish": finish_n,
                    "winOdds": float(raw.get("win_odds") or 0),
                    "placeOdds": float(raw.get("place_odds") or 0),
                    "gate": int(float(raw.get("gate") or 0)),
                    "runningStyle": str(raw.get("running_style") or "").strip(),
                    "popularity": int(float(raw.get("popularity") or 0)),
                    "raceClass": str(raw.get("race_class") or "").strip(),
                    "prevFinish": prev_finish_n,
                    "weightDiff": weight,
                    "jockey": str(raw.get("jockey") or "").strip(),
                    "jockeyChange": str(raw.get("jockey_change") or "").strip(),
                    "sire": str(raw.get("sire") or "").strip(),
                    "broodmareSire": str(raw.get("broodmare_sire") or "").strip(),
                    "venue": venue,
                    "surface": surface,
                    "prevSurface": prev_surface,
                    "distance": int(float(raw.get("distance") or 0)),
                    "interval": str(raw.get("interval") or "").strip(),
                    "distanceChange": str(raw.get("distance_change") or "").strip(),
                    "rideStreak": str(raw.get("ride_streak") or "").strip(),
                    "trackCondition": str(raw.get("track_condition") or "").strip(),
                }
            )
        last = str(chunk[-1].get("id") or "")
        if not last or last == cursor or len(chunk) < PAGE:
            break
        cursor = last
    return rows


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

    today = date.today()
    from_date = (today.replace(year=today.year - LOOKBACK_YEARS) + timedelta(days=1)).isoformat()
    to_date = today.isoformat()
    start_year = today.year - LOOKBACK_YEARS
    slices = []
    for year in range(start_year, today.year + 1):
        for quarter in range(4):
            start, end = quarter_bounds(year, quarter)
            # keep only overlapping window by id prefix year
            if int(end[:4]) < start_year:
                continue
            slices.append((start, end))

    print(f"Scanning JRA rows {from_date} .. {to_date} across {len(slices)} slices")
    t0 = time.time()
    all_rows: list[dict] = []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = [pool.submit(scan_slice, url, key, start, end) for start, end in slices]
        for future in as_completed(futures):
            part = future.result()
            all_rows.extend(part)
            print(f"  +{len(part)} rows (total {len(all_rows)})", flush=True)

    # date window filter (id scan can include a bit outside)
    all_rows = [row for row in all_rows if from_date <= row["date"] <= to_date]
    print(f"Fetched {len(all_rows)} JRA rows in {time.time() - t0:.1f}s")

    sire_counts: dict[str, int] = defaultdict(int)
    bms_counts: dict[str, int] = defaultdict(int)
    for row in all_rows:
        if row["sire"] and row["sire"] != "不明":
            sire_counts[row["sire"]] += 1
        if row["broodmareSire"] and row["broodmareSire"] != "不明":
            bms_counts[row["broodmareSire"]] += 1

    top_sires = [name for name, _ in sorted(sire_counts.items(), key=lambda x: (-x[1], x[0]))[:TOP_N]]
    top_bms = [name for name, _ in sorted(bms_counts.items(), key=lambda x: (-x[1], x[0]))[:TOP_N]]
    print(f"Top sires {len(top_sires)}, top broodmare sires {len(top_bms)}")

    sire_set = set(top_sires)
    bms_set = set(top_bms)
    by_sire: dict[str, list[dict]] = defaultdict(list)
    by_bms: dict[str, list[dict]] = defaultdict(list)
    for row in all_rows:
        if row["sire"] in sire_set:
            by_sire[row["sire"]].append(row)
        if row["broodmareSire"] in bms_set:
            by_bms[row["broodmareSire"]].append(row)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "sire").mkdir(exist_ok=True)
    (OUT_DIR / "broodmare").mkdir(exist_ok=True)
    for path in OUT_DIR.glob("sire/*.json"):
        path.unlink()
    for path in OUT_DIR.glob("broodmare/*.json"):
        path.unlink()

    catalog = {"from": from_date, "to": to_date, "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "sires": [], "broodmareSires": []}
    total_bytes = 0

    def write_kind(kind: str, names: list[str], grouped: dict[str, list[dict]], folder: str, catalog_key: str):
        nonlocal total_bytes
        for name in names:
            rows = grouped.get(name, [])
            if not rows:
                continue
            report = build_report(kind, name, rows, from_date, to_date)
            pid = pedigree_id(kind, name)
            payload = json.dumps(report, ensure_ascii=False, separators=(",", ":"))
            out_path = OUT_DIR / folder / f"{pid}.json"
            out_path.write_text(payload, encoding="utf-8")
            total_bytes += len(payload.encode("utf-8"))
            catalog[catalog_key].append(
                {
                    "id": pid,
                    "name": name,
                    "starts": report["summary"]["starts"],
                    "wins": report["summary"]["wins"],
                    "kind": kind,
                }
            )

    write_kind("sire", top_sires, by_sire, "sire", "sires")
    write_kind("broodmareSire", top_bms, by_bms, "broodmare", "broodmareSires")

    index_path = OUT_DIR / "index.json"
    index_raw = json.dumps(catalog, ensure_ascii=False, separators=(",", ":"))
    index_path.write_text(index_raw, encoding="utf-8")
    total_bytes += len(index_raw.encode("utf-8"))
    print(
        f"Wrote {len(catalog['sires'])} sires + {len(catalog['broodmareSires'])} broodmare sires "
        f"({total_bytes / 1024 / 1024:.2f} MB) to {OUT_DIR}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
