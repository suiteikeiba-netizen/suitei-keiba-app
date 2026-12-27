# -*- coding: utf-8 -*-
"""JRA-VAN Data Lab. の成績を race_entries へ upsert する。

読み込めるもの:
  - JV-Data 固定長（RA / SE / HR / UM / WH 速報馬体重 / WE 馬場 / AV 取消 / JC 騎手変更）
  - 1行1出走の CSV
  - インストール済みの JV-Link（Windows COM）
  - --test で作る模擬10走

登録には .env.local の SUPABASE_SERVICE_ROLE_KEY が必要です。
公開キーでは書き込めません。手順は scripts/SETUP_JRAVAN.md。

取り込みの既定は、重賞（G1・G2・G3・J.G1・J.G2・J.G3）が過去10年、
それ以外が過去5年です。この境界より前の race_entries を消すのは
--cleanup を付けたときだけです。--test と --dry-run では削除しません。
注目馬10選と AI 推奨印のログ（ai_mark_logs）は、実行日から5年より古く、
かつ 2026-12-01 より前のものだけ --cleanup で削除する。直近5年は残す。
"""

from __future__ import annotations

import argparse
import csv
import gc
import http.client
import json
import re
import socket
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_PATH = ROOT / ".env.local"
FLAT_YEARS = 5
STAKES_YEARS = 10
STAKES_CLASS = "重賞"
LOG_START = "2026-12-12"
# 初期デモは R001〜R150 だけ。本番の id は 20241201-05-11-03 の形で、この一覧に入らない。
DEMO_IDS = tuple(f"R{index:03d}" for index in range(1, 151))

# 仕様書の位置は 1 始まり。レコード長は末尾の CR/LF を含む。
RA_LEN = 1272
SE_LEN = 555
HR_LEN = 719
UM_LEN = 1609

VENUES = {
    "01": "札幌",
    "02": "函館",
    "03": "福島",
    "04": "新潟",
    "05": "東京",
    "06": "中山",
    "07": "中京",
    "08": "京都",
    "09": "阪神",
    "10": "小倉",
}

# コード表 2001 地方競馬場（成績表モーダル表示専用・AI計算には不使用）
LOCAL_VENUES = {
    "30": "門別",
    "31": "北見",
    "32": "岩見沢",
    "33": "帯広",
    "34": "旭川",
    "35": "盛岡",
    "36": "水沢",
    "37": "上山",
    "38": "三条",
    "39": "足利",
    "40": "宇都宮",
    "41": "高崎",
    "42": "浦和",
    "43": "船橋",
    "44": "大井",
    "45": "川崎",
    "46": "金沢",
    "47": "笠松",
    "48": "名古屋",
    "49": "紀三井寺",
    "50": "園田",
    "51": "姫路",
    "52": "益田",
    "53": "福山",
    "54": "高知",
    "55": "佐賀",
    "56": "荒尾",
    "57": "中津",
    "58": "札幌(地)",
    "59": "函館(地)",
    "60": "新潟(地)",
    "61": "中京(地)",
}

# コード表 2009。値は (馬場, 回り, 内外)。回り不明は右、内外なしは None。
TRACKS = {
    "10": ("芝", "直線", None),
    "11": ("芝", "左", None),
    "12": ("芝", "左", "外"),
    "13": ("芝", "左", None),
    "14": ("芝", "左", None),
    "15": ("芝", "左", "内"),
    "16": ("芝", "左", "外"),
    "17": ("芝", "右", None),
    "18": ("芝", "右", "外"),
    "19": ("芝", "右", None),
    "20": ("芝", "右", None),
    "21": ("芝", "右", "内"),
    "22": ("芝", "右", "外"),
    "23": ("ダート", "左", None),
    "24": ("ダート", "右", None),
    "25": ("ダート", "左", "内"),
    "26": ("ダート", "右", "外"),
    "27": ("ダート", "左", None),
    "28": ("ダート", "右", None),
    "29": ("ダート", "直線", None),
    "51": ("障害", "右", None),
    "52": ("障害", "右", None),
    "53": ("障害", "左", None),
    "54": ("障害", "右", None),
    "55": ("障害", "右", "外"),
    "56": ("障害", "右", "外"),
    "57": ("障害", "右", "内"),
    "58": ("障害", "右", "内"),
    "59": ("障害", "右", "外"),
}

BABA = {"1": "良", "2": "稍重", "3": "重", "4": "不良"}
TENKO = {"1": "晴", "2": "曇", "3": "雨", "4": "小雨", "5": "雪", "6": "小雪"}
SYUBETU = {
    "11": "2歳",
    "12": "3歳",
    "13": "3歳以上",
    "14": "4歳以上",
    "18": "障害3歳以上",
    "19": "障害4歳以上",
}
JYOKEN = {
    "701": "新馬",
    "702": "未出走",
    "703": "未勝利",
    "005": "1勝クラス",
    "010": "2勝クラス",
    "016": "3勝クラス",
    "999": "オープン",
}
JYURYO = {"1": "ハンデ", "2": "別定", "3": "馬齢", "4": "定量"}
SEXES = {"1": "牡", "2": "牝", "3": "セン"}
CENTERS = {"1": "美浦", "2": "栗東"}
STYLES = {"1": "逃げ", "2": "先行", "3": "差し", "4": "追込"}
# 画面の系統フィルタに合わせた代表名。未掲載の種牡馬は「その他」。
SIRE_LINE_OF = {
    "サンデーサイレンス": "サンデー系",
    "ディープインパクト": "サンデー系",
    "ステイゴールド": "サンデー系",
    "ハーツクライ": "サンデー系",
    "キズナ": "サンデー系",
    "エピファネイア": "サンデー系",
    "ダイワメジャー": "サンデー系",
    "オルフェーヴル": "サンデー系",
    "コントレイル": "サンデー系",
    "ドゥラメンテ": "キングカメハメハ系",
    "キングカメハメハ": "キングカメハメハ系",
    "ロードカナロア": "キングカメハメハ系",
    "ルーラーシップ": "キングカメハメハ系",
    "モーリス": "ミスプロ系",
    "キングマンボ": "ミスプロ系",
    "クロフネ": "ノーザンダンサー系",
    "フレンチデピュティ": "ノーザンダンサー系",
    "ハービンジャー": "ノーザンダンサー系",
    "ブライアンズタイム": "その他",
    "スクリーンヒーロー": "その他",
}

COLUMNS = [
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
    "impost",
    "prev_finish",
    "prev_surface",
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


def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        key, value = text.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def field(raw: bytes, pos: int, length: int) -> bytes:
    start = pos - 1
    return raw[start : start + length]


def text_of(raw: bytes, pos: int, length: int) -> str:
    chunk = field(raw, pos, length)
    value = chunk.decode("cp932", errors="ignore")
    return value.replace("\u3000", " ").strip()


def int_of(raw: bytes, pos: int, length: int) -> int | None:
    token = field(raw, pos, length).decode("ascii", errors="ignore").strip()
    if not token or not token.lstrip("-").isdigit():
        return None
    return int(token)


def tenth(raw: bytes, pos: int, length: int) -> float | None:
    value = int_of(raw, pos, length)
    if value is None or value <= 0 or value >= 999:
        return None
    return round(value / 10, 1)


def put(buf: bytearray, pos: int, data: bytes) -> None:
    buf[pos - 1 : pos - 1 + len(data)] = data


def put_text(buf: bytearray, pos: int, length: int, value: str) -> None:
    raw = value.encode("cp932")
    if len(raw) > length:
        raw = raw[:length]
        index = 0
        while index < len(raw):
            byte = raw[index]
            if 0x81 <= byte <= 0x9F or 0xE0 <= byte <= 0xFC:
                if index + 1 >= len(raw):
                    raw = raw[:index]
                    break
                index += 2
            else:
                index += 1
    put(buf, pos, raw.ljust(length, b" "))


def put_num(buf: bytearray, pos: int, length: int, value: int) -> None:
    put(buf, pos, f"{value:0{length}d}"[-length:].encode("ascii"))


def new_record(kind: str, length: int) -> bytearray:
    buf = bytearray(b" " * length)
    put(buf, 1, kind.encode("ascii"))
    buf[-2:] = b"\r\n"
    return buf


def strip_newline(raw: bytes) -> bytes:
    if raw.endswith(b"\r\n"):
        return raw[:-2]
    if raw.endswith(b"\n") or raw.endswith(b"\r"):
        return raw[:-1]
    return raw


def sire_line(name: str) -> str:
    if name in SIRE_LINE_OF:
        return SIRE_LINE_OF[name]
    for key, line in SIRE_LINE_OF.items():
        if key and key in name:
            return line
    return "その他"


def farm_label(name: str) -> str:
    if "ノーザン" in name:
        return "ノーザンF"
    if "社台" in name:
        return "社台F"
    return "その他"


def owner_type(name: str) -> str:
    if any(word in name for word in ("クラブ", "レーシング", "愛馬会", "オーナーズ")):
        return "クラブ"
    if any(word in name for word in ("株式会社", "有限会社", "（株）", "(株)", "法人", "牧場", "ファーム", "ステーブル")):
        return "法人"
    return "個人"


def race_class(grade: str, conditions: list[str], name: str) -> str:
    # A G1 / B G2 / C G3 / F J.G1 / G J.G2 / H J.G3。L とグレードなしは平場側。
    if grade and grade in "ABCFGH":
        return STAKES_CLASS
    joined = " ".join(conditions) + name
    if "701" in conditions or "新馬" in name:
        return "新馬"
    if "702" in conditions or "703" in conditions or "未勝利" in name or "未出走" in name:
        return "未勝利"
    if "005" in conditions or "1勝" in joined or "５００万" in name or "500万" in name:
        return "1勝"
    if "010" in conditions or "2勝" in joined or "１０００万" in name or "1000万" in name:
        return "2勝"
    if "016" in conditions or "3勝" in joined or "１６００万" in name or "1600万" in name:
        return "3勝"
    if "999" in conditions or "オープン" in name or "OP" in name:
        return "OP"
    return "OP"


def lap_type(first_3f: float | None, last_3f: float | None) -> str:
    if first_3f is None or last_3f is None:
        return "ミドルペース"
    if first_3f <= 34.0 and last_3f <= 35.0:
        return "ハイペース"
    if first_3f >= 35.5:
        return "スローペース"
    gap = last_3f - first_3f
    if gap >= 1.2:
        return "前傾ラップ"
    if gap <= -1.0:
        return "後傾ラップ"
    return "ミドルペース"


def normalize_blood_id(value: str) -> str:
    """血統登録番号の空白を除き、10桁未満の数字はゼロ埋めで揃える。"""
    token = re.sub(r"[\s\u3000]+", "", str(value or ""))
    if token.isdigit() and len(token) <= 10:
        return token.zfill(10)
    return token


def normalize_jockey_code(value: str) -> str:
    """騎手コードの空白を除き、5桁ゼロ埋めに揃える。全ゼロ・空は未設定。"""
    digits = "".join(ch for ch in str(value or "") if ch.isdigit())
    if not digits or set(digits) <= {"0"}:
        return ""
    if len(digits) > 5:
        digits = digits[-5:]
    return digits.zfill(5)


def jockey_name_key(value: str) -> str:
    """空白・全角半角・先頭イニシャルを除いた騎手名。空は同一騎手にしない。"""
    text = unicodedata.normalize("NFKC", str(value or ""))
    text = re.sub(r"[\s\u3000]+", "", text)
    text = re.sub(r"^[A-Za-z]+[.・･]+", "", text)
    return text.replace(".", "").replace("・", "").replace("･", "")


def same_jockey_identity(previous_code: str, current_code: str, previous_name: str, current_name: str) -> bool:
    """コードが両方あればゼロ埋め後のコードで比較する。違う騎手は継続にしない。"""
    prev_code = normalize_jockey_code(previous_code)
    cur_code = normalize_jockey_code(current_code)
    if prev_code and cur_code:
        return prev_code == cur_code
    prev_name = jockey_name_key(previous_name)
    cur_name = jockey_name_key(current_name)
    return bool(prev_name) and prev_name == cur_name


def ride_streak_label(same_before: int, has_previous: bool) -> str:
    """今日を含めた同一騎手の連続数。前走が無い、または騎手が違うときはテン乗り。"""
    if not has_previous or same_before <= 0:
        return "テン乗り"
    total = same_before + 1
    if total == 2:
        return "継続2戦目"
    if total <= 4:
        return "3〜4戦目"
    return "5戦目以上"


def interval_label(days: int | None) -> str:
    if days is None:
        return "休み明け"
    if days <= 13:
        return "連闘"
    if days <= 20:
        return "中1週"
    if days <= 27:
        return "中2週"
    if days <= 34:
        return "中3週"
    return "休み明け"


def parse_time_diff_sec(raw: bytes) -> float | None:
    """SE レコード 533 バイト目（4桁・符号付き0.1秒単位）の着差を秒数で返す。"""
    token = field(raw, 533, 4).decode("ascii", errors="ignore").strip()
    if len(token) != 4 or token[0] not in {"+", "-"} or not token[1:].isdigit():
        return None
    val = int(token[1:])
    if val >= 999:
        return None
    sec = round(val / 10.0, 1)
    return -sec if token[0] == "-" else sec


def official_race_name(race: dict) -> str:
    """RA レコードから正式なレース名（平場戦は年齢・競走条件表記）を返す。"""
    raw_name = str(race.get("race_name") or "").strip()
    if raw_name:
        return raw_name
    syubetu = SYUBETU.get(str(race.get("syubetu_code") or ""), "")
    jyoken = JYOKEN.get(str(race.get("cond_code") or ""), "")
    if syubetu or jyoken:
        return f"{syubetu}{jyoken}"
    return f"{race.get('venue', '')}{race.get('surface', '')}{race.get('distance', '')}"


def parse_finish_time(raw: bytes) -> float | None:
    # 仕様書の走破タイムは位置 339・4バイト。340 から読むと1桁ずれて空になるか、別の数値になる。
    token = field(raw, 339, 4).decode("ascii", errors="ignore").strip()
    if len(token) != 4 or not token.isdigit() or token in {"0000", "9999"}:
        return None
    minutes = int(token[0])
    seconds = int(token[1:3])
    tenth_digit = int(token[3])
    if seconds >= 60:
        return None
    return round(minutes * 60 + seconds + tenth_digit / 10, 1)


def length_name(seconds: float) -> str:
    if seconds <= 0.02:
        return "ハナ"
    if seconds <= 0.06:
        return "アタマ"
    if seconds <= 0.12:
        return "クビ"
    if seconds <= 0.18:
        return "1/2"
    if seconds <= 0.28:
        return "1馬身"
    if seconds <= 0.4:
        return "1.1/2"
    if seconds <= 0.55:
        return "2馬身"
    if seconds <= 0.8:
        return "3馬身"
    return "大差"


def margin_label(finish: int, seconds: float) -> str:
    gap = round(max(seconds, 0), 1)
    if finish == 1:
        return f"+{gap:.1f}秒({length_name(gap)})"
    if gap <= 0.02:
        return "ハナ"
    if gap <= 0.06:
        return "アタマ"
    if gap <= 0.12:
        return "クビ"
    if gap <= 0.18:
        return "1/2"
    return f"{gap:.1f}秒差"


def margin_code_seconds(code: str) -> float | None:
    key = code.replace(" ", "").replace("　", "")
    table = {
        "ﾊﾅ": 0.0,
        "ハナ": 0.0,
        "ｱﾀ": 0.0,
        "ｱﾀﾏ": 0.0,
        "アタマ": 0.0,
        "ｸﾋﾞ": 0.1,
        "クビ": 0.1,
        "1/2": 0.1,
        "3/4": 0.2,
        "1": 0.2,
        "11/4": 0.3,
        "11/2": 0.3,
        "13/4": 0.4,
        "2": 0.4,
        "21/2": 0.5,
        "3": 0.6,
        "4": 0.8,
        "5": 1.0,
        "大差": 2.0,
        "大": 2.0,
    }
    return table.get(key)


def pci_value(finish_time: object, last_3f: object, distance: object) -> float | None:
    try:
        time_sec = float(finish_time)  # type: ignore[arg-type]
        agari = float(last_3f)  # type: ignore[arg-type]
        metres = int(distance)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if agari <= 20.0 or agari >= 60.0 or metres <= 600 or time_sec <= agari:
        return None
    value = (((time_sec - agari) / (metres - 600)) * 600 / agari) * 50
    if value < 15.0 or value > 95.0:
        return None
    return round(value, 1)


GOING_ADD = {"良": 0.0, "稍重": 0.7, "重": 1.5, "不良": 2.4}
SPEED_INDEX_GOING_BIAS = {"良": 0.0, "稍重": 5.0, "重": 11.0, "不良": 17.0}
SPEED_INDEX_TURF_BASE_SPEED = 16.95
SPEED_INDEX_DIRT_BASE_SPEED = 16.05
SPEED_INDEX_JUMP_BASE_SPEED = 14.0
SPEED_INDEX_BASE_POINTS = 80.0
SPEED_INDEX_IMPOST_COEFF = 1.5
SPEED_INDEX_DEFAULT_IMPOST = 55.0
SPEED_INDEX_MIN = 1


def plausible_clock(distance: object, seconds: object, surface: object = None) -> bool:
    """物理的に妥当な走破時計か判定する（DB破損時計を確実に遮断）。"""
    try:
        metres = int(distance)  # type: ignore[arg-type]
        clock = float(seconds)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return False
    if metres <= 0 or clock <= 0:
        return False
    pace = metres / clock
    if surface == "障害":
        return 11.0 <= pace <= 16.0
    max_pace = 18.8 if metres <= 1000 else 18.2
    return 13.5 <= pace <= max_pace


def speed_index_of(
    distance: object,
    surface: object,
    going: object,
    seconds: object,
    impost: object = None,
) -> int | None:
    """画面の speedIndexFromClock（csi15）と完全同一。基準値80・馬場差＆斤量補正・上限120キャップ撤廃。"""
    if not plausible_clock(distance, seconds, surface):
        return None
    metres = int(distance)  # type: ignore[arg-type]
    clock = float(seconds)  # type: ignore[arg-type]
    bias_pts = SPEED_INDEX_GOING_BIAS.get(str(going or "良"), 0.0)
    if surface == "芝":
        base = max(16.0, min(17.7, SPEED_INDEX_TURF_BASE_SPEED + (1600.0 - metres) * 0.00075))
    elif surface == "ダート":
        base = max(15.1, min(16.9, SPEED_INDEX_DIRT_BASE_SPEED + (1600.0 - metres) * 0.00125))
    else:
        base = SPEED_INDEX_JUMP_BASE_SPEED
    base_time = metres / base
    dist_idx = 1000.0 / base_time
    try:
        imp = float(impost) if impost is not None else SPEED_INDEX_DEFAULT_IMPOST
    except (TypeError, ValueError):
        imp = SPEED_INDEX_DEFAULT_IMPOST
    raw = (
        (base_time - clock) * dist_idx
        + bias_pts
        + (imp - SPEED_INDEX_DEFAULT_IMPOST) * SPEED_INDEX_IMPOST_COEFF
        + SPEED_INDEX_BASE_POINTS
    )
    return int(max(SPEED_INDEX_MIN, round(raw)))


def apply_pci(rows: list[dict]) -> None:
    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        grouped[str(row.get("_race_id") or row.get("id"))].append(row)
    for members in grouped.values():
        for row in members:
            if row.get("pci") is None:
                row["pci"] = pci_value(row.get("finish_time_sec"), row.get("last_3f"), row.get("distance"))
        placed = [
            float(row["pci"])
            for row in members
            if row.get("finish") in {1, 2, 3} and isinstance(row.get("pci"), (int, float))
        ]
        pci3 = round(sum(placed) / len(placed), 1) if placed else None
        winners = [
            row
            for row in members
            if row.get("finish") == 1 and isinstance(row.get("finish_time_sec"), (int, float))
        ]
        rpci = None
        if winners:
            winner = min(winners, key=lambda item: float(item["finish_time_sec"]))
            rpci = pci_value(winner.get("finish_time_sec"), winner.get("last_3f"), winner.get("distance"))
        for row in members:
            if row.get("pci3") is None:
                row["pci3"] = pci3
            if row.get("rpci") is None:
                row["rpci"] = rpci
            if row.get("speed_index") is None:
                row["speed_index"] = speed_index_of(
                    row.get("distance"), row.get("surface"), row.get("track_condition"), row.get("finish_time_sec")
                )


def compute_pit_speed_index_avg3_map(
    upcoming_rows: list[dict],
    hist_parquet_path: Path | None = None,
) -> dict[str, dict[str, float | int | None]]:
    """
    未確定レース（upcoming_rows）に対して厳密PIT独自スピード指数（csi15_avg3）と
    レース内相対順位を自動算出するヘルパー（既存 speed_index_of およびDBスキーマは非破壊）。
    """
    if not upcoming_rows:
        return {}
    try:
        import pandas as pd
        ml_dir = Path(__file__).resolve().parent.parent / "ml"
        if str(ml_dir) not in sys.path:
            sys.path.insert(0, str(ml_dir))
        from pit_speed_index import compute_upcoming_pit_csi15_avg3

        pq_path = hist_parquet_path or (ml_dir / "data" / "raw_race_entries.parquet")
        if not pq_path.exists():
            return {}
        hist_df = pd.read_parquet(
            pq_path,
            columns=[
                "id", "date", "venue", "surface", "distance", "race_class",
                "track_condition", "horse", "impost", "finish_time_sec", "finish",
            ],
        )
        by_race: dict[str, list[dict]] = defaultdict(list)
        for r in upcoming_rows:
            rid = str(r.get("race_id") or "")
            if rid:
                by_race[rid].append(r)
        merged: dict[str, dict[str, float | int | None]] = {}
        for rid, horses in by_race.items():
            r_date = rid.split("|", 1)[0][:10]
            if len(r_date) != 10:
                continue
            res = compute_upcoming_pit_csi15_avg3(hist_df, horses, race_date=r_date)
            for h_key, info in res.items():
                merged[f"{rid}|{h_key}"] = info
        return merged
    except Exception:
        return {}


VALID_RUNNING_STYLES = ("逃げ", "先行", "差し", "追込")


def resolve_dominant_running_style(starts: list[dict], fallback: str = "先行") -> str:
    """直近最大5走の running_style の最頻値を返す（同数はより直近の走を優先、0件時は fallback）。"""
    counts: dict[str, int] = {}
    first_index: dict[str, int] = {}
    for idx, item in enumerate(starts[:5]):
        style = str(item.get("running_style") or "").strip()
        if style not in VALID_RUNNING_STYLES:
            continue
        counts[style] = counts.get(style, 0) + 1
        if style not in first_index:
            first_index[style] = idx
    if not counts:
        return fallback
    return max(counts.keys(), key=lambda s: (counts[s], -first_index[s]))


def distance_change(previous: int | None, current: int) -> str:
    if previous is None or previous == current:
        return "同距離"
    if current > previous:
        return "距離延長"
    return "距離短縮"


def running_style(code: str, corner4: int | None) -> str:
    if code in STYLES:
        return STYLES[code]
    if corner4 == 1:
        return "逃げ"
    if corner4 is not None and corner4 <= 4:
        return "先行"
    if corner4 is not None and corner4 <= 8:
        return "差し"
    if corner4 is not None:
        return "追込"
    return "先行"


def post_time_of(raw: bytes) -> str:
    clock = text_of(raw, 874, 4)
    if len(clock) == 4 and clock.isdigit() and int(clock[:2]) < 24 and int(clock[2:]) < 60:
        return f"{clock[:2]}:{clock[2:]}"
    return ""


def impost_of(raw: bytes) -> float:
    token = text_of(raw, 289, 3)
    if token.isdigit():
        value = int(token) / 10
        if 40 <= value <= 70:
            return value
    return 55.0


def course_letter(raw: str) -> str:
    letter = raw.strip()[:1].upper()
    return letter if letter and letter in "ABCD" else "A"


def wh_weight(raw: bytes, base: int) -> tuple[int | None, int | None]:
    """馬番の位置 base から、その馬の速報体重と前走比を返す。計量不能・取消・初出走は None。"""
    weight_token = field(raw, base + 38, 3).decode("ascii", errors="ignore").strip()
    sign = field(raw, base + 41, 1).decode("ascii", errors="ignore")
    diff_token = field(raw, base + 42, 3).decode("ascii", errors="ignore").strip()
    weight = int(weight_token) if weight_token.isdigit() else None
    if weight is None or weight < 2 or weight > 998:
        return None, None
    if not diff_token.isdigit():
        return weight, None
    diff = int(diff_token)
    if diff == 999 or diff > 998:
        return weight, None
    if diff == 0:
        return weight, 0
    mark = sign.strip()
    if mark == "-":
        return weight, -diff
    if mark == "+":
        return weight, diff
    return weight, None


def fetch_jra_cushion_and_moist() -> tuple[dict[str, float], dict[str, dict]]:
    """JRA公式サイトの最新馬場情報から競馬場ごとのクッション値と含水率を取得する。"""
    cushions: dict[str, float] = {}
    moistures: dict[str, dict] = {}
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}

    # クッション値
    try:
        url_cushion = "https://www.jra.go.jp/keiba/baba/_data_cushion.html"
        req = urllib.request.Request(url_cushion, headers=headers)
        with urllib.request.urlopen(req, timeout=10) as response:
            html = response.read().decode("cp932", errors="ignore")
        blocks = re.findall(r'title=[\'"]([^\'"]+)[\'"][^>]*>([\s\S]*?)<\/div><!-- \/\[#rc', html)
        for venue, content in blocks:
            match = re.search(r'class=[\'"]cushion[\'"]>(\d+\.?\d*)', content)
            if match:
                try:
                    cushions[venue.strip()] = float(match.group(1))
                except ValueError:
                    pass
    except Exception as error:
        print(f"JRAクッション値の取得をスキップしました: {error}")

    # 含水率
    try:
        url_moist = "https://www.jra.go.jp/keiba/baba/_data_moist.html"
        req = urllib.request.Request(url_moist, headers=headers)
        with urllib.request.urlopen(req, timeout=10) as response:
            html = response.read().decode("cp932", errors="ignore")
        blocks = re.findall(r'title=[\'"]([^\'"]+)[\'"][^>]*>([\s\S]*?)<\/div><!-- \/\[#rc', html)
        for venue, content in blocks:
            turf_m = re.search(r'class=[\'"]turf[\'"][^>]*>[\s\S]*?<span class=[\'"]mg[\'"][^>]*>(\d+\.?\d*)', content)
            dirt_m = re.search(r'class=[\'"]dirt[\'"][^>]*>[\s\S]*?<span class=[\'"]mg[\'"][^>]*>(\d+\.?\d*)', content)
            moistures[venue.strip()] = {
                "turf": float(turf_m.group(1)) if turf_m else None,
                "dirt": float(dirt_m.group(1)) if dirt_m else None,
            }
    except Exception as error:
        print(f"JRA含水率の取得をスキップしました: {error}")

    return cushions, moistures


class Bundle:
    def __init__(self) -> None:
        self.races: dict[tuple, dict] = {}
        self.runners: dict[tuple, dict] = {}
        self.horses: dict[str, dict] = {}
        self.payouts: dict[tuple, dict] = {}
        self.cards: dict[tuple, dict] = {}
        self.exported_payouts: list[dict] = []
        self.exported_upcoming: list[dict] = []
        self.weights: dict[str, dict] = {}
        self.scratches: set[str] = set()
        self.jockeys: dict[str, dict] = {}
        self.goings: dict[tuple[str, str], dict] = {}
        self.cushions: dict[str, float] = {}
        self.moistures: dict[str, dict] = {}
        self.odds: dict[str, dict] = {}
        self.confirmed_tickets: dict[str, list[dict]] = {}
        self.saw_meeting = False

    def add_bytes(self, raw: bytes) -> None:
        body = strip_newline(raw)
        if len(body) < 2:
            return
        kind = body[:2].decode("ascii", errors="ignore")
        if kind == "RA":
            self.add_ra(body)
        elif kind == "SE":
            self.add_se(body)
        elif kind == "HR":
            self.add_hr(body)
        elif kind == "UM":
            self.add_um(body)
        elif kind == "WH":
            self.add_wh(body)
        elif kind == "WE":
            self.add_we(body)
        elif kind == "AV":
            self.add_av(body)
        elif kind == "JC":
            self.add_jc(body)
        elif kind == "O1":
            self.add_o1(body)

    def add_ra(self, raw: bytes) -> None:
        kubun = text_of(raw, 3, 1)
        if kubun in {"0", "9"}:
            return
        year = text_of(raw, 12, 4)
        mmdd = text_of(raw, 16, 4)
        venue_code = text_of(raw, 20, 2)
        race_no = int_of(raw, 26, 2) or 0
        key = (year, mmdd, venue_code, race_no)
        track = text_of(raw, 706, 2)
        surface, direction, loop = TRACKS.get(track, ("芝", "右", None))
        baba_code = text_of(raw, 889, 1) if surface != "ダート" else text_of(raw, 890, 1)
        if surface == "ダート":
            baba_code = text_of(raw, 890, 1) or baba_code
        conditions = [text_of(raw, pos, 3) for pos in (623, 626, 629, 632, 635)]
        grade_code = text_of(raw, 615, 1)
        syubetu_code = text_of(raw, 617, 2)
        kigo_code = text_of(raw, 619, 3)
        jyuryo_code = text_of(raw, 622, 1)
        cond_code = next((c for c in reversed(conditions) if c and c != "000"), "")
        weather = TENKO.get(text_of(raw, 888, 1), "")
        name = text_of(raw, 33, 60) or text_of(raw, 573, 20)
        self.races[key] = {
            "date": f"{year}-{mmdd[:2]}-{mmdd[2:4]}" if len(year) == 4 and len(mmdd) == 4 else "",
            "race_name": name,
            "venue": VENUES.get(venue_code) or LOCAL_VENUES.get(venue_code) or venue_code or "不明",
            "venue_code": venue_code,
            "race_no": race_no,
            "meeting_day": int_of(raw, 24, 2) or 1,
            "surface": surface,
            "direction": direction,
            "loop": loop,
            "distance": int_of(raw, 698, 4) or 0,
            "course_code": course_letter(text_of(raw, 710, 2)),
            "race_class": race_class(grade_code, conditions, name),
            "grade_code": grade_code,
            "syubetu_code": syubetu_code,
            "kigo_code": kigo_code,
            "jyuryo_code": jyuryo_code,
            "cond_code": cond_code,
            "weather": weather,
            "post_time": post_time_of(raw),
            "field_size": int_of(raw, 884, 2) or int_of(raw, 882, 2) or 0,
            "track_condition": BABA.get(baba_code, "良"),
            "first_3f": tenth(raw, 970, 3),
            "race_last_3f": tenth(raw, 976, 3),
            "kubun": kubun,
        }

    def add_se(self, raw: bytes) -> None:
        kubun = text_of(raw, 3, 1)
        if kubun in {"0", "9"}:
            return
        year = text_of(raw, 12, 4)
        mmdd = text_of(raw, 16, 4)
        venue_code = text_of(raw, 20, 2)
        race_no = int_of(raw, 26, 2) or 0
        umaban = int_of(raw, 29, 2) or 0
        blood_id = normalize_blood_id(text_of(raw, 31, 10))
        horse_name = text_of(raw, 41, 36)
        finish = int_of(raw, 335, 2) or 0
        abnormal = text_of(raw, 332, 1)
        scratched = abnormal in {"1", "2", "3"}
        unfinished = (not scratched) and abnormal in {"", "0"} and finish <= 0
        # 木曜夕方の「出走馬確定（枠順・馬番未確定）」は umaban=0 / gate=0 の未確定 SE として受け入れる
        is_pre_draw = unfinished and umaban <= 0 and bool(blood_id.strip("0") or horse_name)
        if (umaban <= 0 and not is_pre_draw) or (not scratched and not unfinished and (abnormal not in {"", "0"} or finish <= 0)):
            return
        if scratched:
            finish = 0
        weight_sign = text_of(raw, 328, 1)
        weight_delta_raw = int_of(raw, 329, 3)
        if weight_delta_raw is None or weight_delta_raw > 60:
            weight_delta = 0
        else:
            weight_delta = -weight_delta_raw if weight_sign == "-" else weight_delta_raw
        previous_jockey = normalize_jockey_code(text_of(raw, 302, 5))
        jockey_code = normalize_jockey_code(text_of(raw, 297, 5))
        changed = bool(previous_jockey) and previous_jockey != jockey_code
        gate_raw = int_of(raw, 28, 1) or 0
        key = (
            (year, mmdd, venue_code, race_no, f"pre:{blood_id or horse_name}")
            if is_pre_draw
            else (year, mmdd, venue_code, race_no, umaban)
        )
        rank = {"7": 7, "6": 6, "5": 5, "4": 4, "3": 3, "2": 2, "1": 1}.get(kubun, 0)
        store = self.cards if unfinished else self.runners
        current = store.get(key)
        if current and current["rank"] > rank:
            return
        store[key] = {
            "rank": rank,
            "race_key": (year, mmdd, venue_code, race_no),
            "blood_id": blood_id,
            "horse": horse_name,
            "gate": 0 if is_pre_draw else (gate_raw if 1 <= gate_raw <= 8 else 1),
            "umaban": 0 if is_pre_draw else umaban,
            "impost": impost_of(raw),
            "sex": SEXES.get(text_of(raw, 79, 1), "牡"),
            "age": int_of(raw, 83, 2) or 0,
            "center": CENTERS.get(text_of(raw, 85, 1), "美浦"),
            "trainer": text_of(raw, 91, 8),
            "owner_name": text_of(raw, 105, 64),
            "jockey": text_of(raw, 307, 8),
            "jockey_code": jockey_code,
            "jockey_changed_in_race": changed,
            "body_weight": int_of(raw, 325, 3) or 0,
            "weight_diff": weight_delta,
            "finish": finish,
            "scratched": scratched,
            "finish_time_sec": parse_finish_time(raw),
            "time_diff_sec": parse_time_diff_sec(raw),
            "opponent": text_of(raw, 404, 36),
            "margin_code_sec": margin_code_seconds(text_of(raw, 343, 3)),
            "corner4": int_of(raw, 358, 2),
            "win_odds": tenth(raw, 360, 4) or 0.0,
            "popularity": int_of(raw, 364, 2) or 0,
            "last_3f": tenth(raw, 391, 3),
            "running_style": running_style(text_of(raw, 553, 1), int_of(raw, 358, 2)),
            "date_key": f"{year}{mmdd}",
        }

    def add_hr(self, raw: bytes) -> None:
        if text_of(raw, 3, 1) in {"0", "9"}:
            return
        key = (text_of(raw, 12, 4), text_of(raw, 16, 4), text_of(raw, 20, 2), int_of(raw, 26, 2) or 0)
        wins: dict[int, int] = {}
        places: dict[int, int] = {}
        for index in range(3):
            base = 103 + index * 13
            horse_no = int_of(raw, base, 2) or 0
            payout = int_of(raw, base + 2, 9) or 0
            if horse_no and payout:
                wins[horse_no] = payout
        for index in range(5):
            base = 142 + index * 13
            horse_no = int_of(raw, base, 2) or 0
            payout = int_of(raw, base + 2, 9) or 0
            if horse_no and payout:
                places[horse_no] = payout
        self.payouts[key] = {
            "win": wins,
            "place": places,
            "quinella": read_combos(raw, 246, 3, 16, 4),
            "exacta": read_combos(raw, 454, 6, 16, 4),
            "trio": read_combos(raw, 550, 3, 18, 6),
            "trifecta": read_combos(raw, 604, 6, 19, 6),
        }

    def add_um(self, raw: bytes) -> None:
        if text_of(raw, 3, 1) == "0":
            return
        blood_id = normalize_blood_id(text_of(raw, 12, 10))
        if not blood_id.strip("0"):
            return
        # DIFN は 1609 バイト・繁殖登録番号10桁。DIFF は 1577 バイト・8桁で、血統の位置が違う。
        legacy = len(raw) < 1600
        if legacy:
            sire = text_of(raw, 205 + 8, 36)
            broodmare_sire = text_of(raw, 205 + 4 * 44 + 8, 36)
            center = text_of(raw, 821, 1)
            trainer = text_of(raw, 827, 8)
            farm_name = text_of(raw, 861, 70)
            owner_name = text_of(raw, 957, 64)
        else:
            sire = text_of(raw, 205 + 10, 36)
            broodmare_sire = text_of(raw, 205 + 4 * 46 + 10, 36)
            center = text_of(raw, 849, 1)
            trainer = text_of(raw, 855, 8)
            farm_name = text_of(raw, 891, 72)
            owner_name = text_of(raw, 989, 64)
        current = self.horses.get(blood_id, {})
        if current.get("sire") and current.get("sire") != "不明" and (not sire or sire == "不明"):
            return
        self.horses[blood_id] = {
            "sire": sire or current.get("sire") or "不明",
            "broodmare_sire": broodmare_sire or current.get("broodmare_sire") or "不明",
            "farm_name": farm_name or current.get("farm_name") or "",
            "owner_name": owner_name or current.get("owner_name") or "",
            "sex": SEXES.get(text_of(raw, 201, 1), "") or current.get("sex") or "",
            "trainer": trainer or current.get("trainer") or "",
            "center": CENTERS.get(center, "") or current.get("center") or "",
        }

    def add_wh(self, raw: bytes) -> None:
        """速報馬体重。位置は仕様書の1始まり。成績の race_entries には書かない。"""
        if text_of(raw, 3, 1) in {"0", "9"}:
            return
        year = text_of(raw, 12, 4)
        mmdd = text_of(raw, 16, 4)
        venue_code = text_of(raw, 20, 2)
        race_no = int_of(raw, 26, 2) or 0
        if len(year) != 4 or len(mmdd) != 4 or venue_code not in VENUES or race_no <= 0:
            return
        date = f"{year}-{mmdd[:2]}-{mmdd[2:]}"
        race_id = f"{date}|{VENUES[venue_code]}|{race_no}"
        for index in range(18):
            base = 36 + index * 45
            number = int_of(raw, base, 2) or 0
            if number <= 0:
                continue
            weight, diff = wh_weight(raw, base)
            self.weights[f"{race_id}-{number}"] = {
                "id": f"{race_id}-{number}",
                "body_weight": weight,
                "body_weight_diff": diff,
            }

    def add_we(self, raw: bytes) -> None:
        """天候・馬場。変更区分に応じて最新天候と馬場を保持する。"""
        if text_of(raw, 3, 1) in {"0", "9"}:
            return
        when = meeting_of(raw)
        if not when:
            return
        chg = text_of(raw, 34, 1)
        weather = TENKO.get(text_of(raw, 35, 1))
        turf = BABA.get(text_of(raw, 36, 1)) if chg != "2" else None
        dirt = BABA.get(text_of(raw, 37, 1)) if chg != "2" else None
        if not weather and not turf and not dirt:
            return
        current = self.goings.get(when, {"going_turf": None, "going_dirt": None, "weather": None})
        if weather:
            current["weather"] = weather
        if turf:
            current["going_turf"] = turf
        if dirt:
            current["going_dirt"] = dirt
        self.goings[when] = current

    def add_av(self, raw: bytes) -> None:
        """出走取消・競走除外。馬番が取れないレコードは無視する。"""
        if text_of(raw, 3, 1) not in {"1", "2"}:
            return
        race_id = race_id_of(raw)
        number = int_of(raw, 36, 2) or 0
        if not race_id or number <= 0:
            return
        self.scratches.add(f"{race_id}-{number}")

    def add_jc(self, raw: bytes) -> None:
        """騎手変更。未定のままなら騎手名は空のままにし、後から名前が入ったレコードで上書きする。"""
        if text_of(raw, 3, 1) in {"0", "9"}:
            return
        race_id = race_id_of(raw)
        number = int_of(raw, 36, 2) or 0
        if not race_id or number <= 0:
            return
        name = text_of(raw, 82, 34)
        code = normalize_jockey_code(text_of(raw, 77, 5))
        weight = int_of(raw, 74, 3)
        impost = round(weight / 10, 1) if weight and 400 <= weight <= 700 else None
        if not name or name == "未定":
            name = ""
        self.jockeys[f"{race_id}-{number}"] = {"jockey": name, "jockey_code": code, "impost": impost}

    def add_o1(self, raw: bytes) -> None:
        """速報オッズ(0B31 O1): 馬番別の単勝オッズ・人気順を保持する。未発売/取消の無効値は無視。"""
        if text_of(raw, 3, 1) in {"0", "9"}:
            return
        if text_of(raw, 40, 1) in {"0", "1"}:
            return
        race_id = race_id_of(raw)
        if not race_id:
            return
        for index in range(28):
            base = 44 + index * 8
            if base + 7 > len(raw):
                break
            number = int_of(raw, base, 2) or 0
            if number <= 0:
                continue
            odds_raw = int_of(raw, base + 2, 4)
            if odds_raw is None or odds_raw <= 0:
                continue
            popularity = int_of(raw, base + 6, 2) or 0
            self.odds[f"{race_id}-{number}"] = {
                "win_odds": round(odds_raw / 10, 1),
                "popularity": popularity,
            }


def meeting_of(raw: bytes) -> tuple[str, str] | None:
    year = text_of(raw, 12, 4)
    mmdd = text_of(raw, 16, 4)
    venue_code = text_of(raw, 20, 2)
    if len(year) != 4 or len(mmdd) != 4 or venue_code not in VENUES:
        return None
    return f"{year}-{mmdd[:2]}-{mmdd[2:]}", VENUES[venue_code]


def race_id_of(raw: bytes) -> str:
    when = meeting_of(raw)
    race_no = int_of(raw, 26, 2) or 0
    if not when or race_no <= 0:
        return ""
    return f"{when[0]}|{when[1]}|{race_no}"


def read_combos(raw: bytes, start: int, count: int, size: int, digits: int) -> list[dict]:
    """馬連・馬単は組番4桁、3連複・3連単は6桁。払戻は組番の直後9桁。並びは着順のまま残す。"""
    found: list[dict] = []
    for index in range(count):
        base = start + index * size
        token = field(raw, base, digits).decode("ascii", errors="ignore")
        if not token.strip() or set(token) <= {"0", " "}:
            continue
        horses: list[int] = []
        valid = True
        for offset in range(0, digits, 2):
            part = token[offset : offset + 2]
            if not part.isdigit():
                valid = False
                break
            number = int(part)
            if number <= 0:
                valid = False
                break
            horses.append(number)
        if not valid:
            continue
        payout = int_of(raw, base + digits, 9) or 0
        if payout <= 0:
            continue
        found.append({"horses": horses, "payout": payout})
    return found


def fit_numeric(row: dict) -> None:
    """numeric(4,1) などは絶対値が桁を超えると登録できない。壊れた値は空にする。"""
    for key, limit in (
        ("prev_margin_sec", 1000),
        ("cushion", 1000),
        ("pci", 1000),
        ("pci3", 1000),
        ("rpci", 1000),
        ("finish_time_sec", 100000),
        ("best_course_time_sec", 100000),
    ):
        value = row.get(key)
        if isinstance(value, (int, float)) and abs(float(value)) >= limit:
            row[key] = None
    for key in ("first_3f", "last_3f"):
        value = row.get(key)
        if not isinstance(value, (int, float)) or abs(float(value)) >= 10000:
            row[key] = 35.0
    for key in ("win_odds", "place_odds"):
        value = row.get(key)
        if not isinstance(value, (int, float)) or abs(float(value)) >= 10000000:
            row[key] = 0.0


def build_upcoming_race_label(race: dict, latest_weather: str | None = None) -> str:
    """出走表見出し用の race_label を組み立てる。
    形式: `HH:MM レース名 || 年齢・クラス・重量条件 || 内外回り || 天候 || グレード`
    既存の `HH:MM レース名` と互換性を保ちつつ、追加メタを || 区切りで渡す。
    """
    venue = str(race.get("venue") or "")
    syubetu = SYUBETU.get(str(race.get("syubetu_code") or ""), "")
    cond_code = str(race.get("cond_code") or "")
    jyoken = JYOKEN.get(cond_code, "")
    jyuryo = JYURYO.get(str(race.get("jyuryo_code") or ""), "")
    kigo = str(race.get("kigo_code") or "")
    filly_only = len(kigo) >= 2 and kigo[1] == "2"

    raw_name = str(race.get("race_name") or "").strip()
    if raw_name:
        display_name = raw_name
    elif cond_code == "701" and venue:
        display_name = f"メイクデビュー{venue}"
    elif syubetu or jyoken:
        display_name = f"{syubetu}{jyoken}"
    else:
        display_name = f"{venue}{race.get('surface', '')}{race.get('distance', '')}"

    cond_parts: list[str] = []
    if jyoken:
        cond_parts.append(jyoken)
    if filly_only:
        cond_parts.append("牝")
    if jyuryo:
        cond_parts.append(jyuryo)
    cond_tail = "・".join(cond_parts)
    if syubetu and cond_tail:
        condition_text = f"{syubetu} {cond_tail}"
    else:
        condition_text = syubetu or cond_tail

    loop = str(race.get("loop") or "")
    weather = str(latest_weather or race.get("weather") or "")
    grade = str(race.get("grade_code") or "").strip()
    course_code = str(race.get("course_code") or "").strip()
    post = str(race.get("post_time") or "").strip()
    head = f"{post} {display_name}".strip()
    if condition_text or loop or weather or grade or course_code:
        return f"{head} || {condition_text} || {loop} || {weather} || {grade} || {course_code}".rstrip()
    return head


def upcoming_rows_from_bundle(bundle: Bundle) -> list[dict]:
    """着順の無い SE を出馬表にする。中央10場だけ。
    枠順確定後は id=race_id-馬番、木曜夕方の枠順確定前（馬番0）は id=race_id-pre-<血統ID/連番>・gate=0・horse_number=0。
    同一レースに確定行と未確定行が混在する場合は確定行のみ採用する。
    """
    by_race: dict[tuple, list[dict]] = defaultdict(list)
    for runner in bundle.cards.values():
        by_race[runner["race_key"]].append(runner)

    rows: list[dict] = []
    for race_key, members in by_race.items():
        race = bundle.races.get(race_key)
        if not race or not race.get("date") or race.get("venue_code") not in VENUES:
            continue
        venue = race["venue"]
        race_no = int(race["race_no"])
        race_id = f"{race['date']}|{venue}|{race_no}"
        going_info = bundle.goings.get((race["date"], venue), {})
        label = build_upcoming_race_label(race, going_info.get("weather"))

        confirmed_members = [r for r in members if int(r.get("umaban") or 0) > 0]
        use_members = confirmed_members if confirmed_members else members
        is_pre_draw = len(confirmed_members) == 0

        if is_pre_draw:
            use_members = sorted(use_members, key=lambda r: (str(r.get("horse") or ""), str(r.get("blood_id") or "")))
        else:
            use_members = sorted(use_members, key=lambda r: int(r.get("umaban") or 0))

        used_ids: set[str] = set()
        for idx, runner in enumerate(use_members, start=1):
            number = 0 if is_pre_draw else int(runner["umaban"])
            if is_pre_draw:
                blood_token = re.sub(r"[^0-9A-Za-z]", "", normalize_blood_id(str(runner.get("blood_id") or "")))
                base_id = f"{race_id}-pre-{blood_token or f'h{idx:02d}'}"
                row_id = base_id if base_id not in used_ids else f"{base_id}-{idx:02d}"
            else:
                row_id = f"{race_id}-{number}"
            used_ids.add(row_id)

            master = bundle.horses.get(normalize_blood_id(str(runner.get("blood_id") or "")), {})
            gate_val = 0 if is_pre_draw else min(max(int(runner["gate"]), 1), 8)
            odds_key = f"{race_id}-{number}" if number > 0 else ""
            rows.append(
                {
                    "id": row_id,
                    "race_id": race_id,
                    "race_label": label,
                    "venue": venue,
                    "race_no": race_no,
                    "surface": race["surface"] if race["surface"] in {"芝", "ダート", "障害"} else "芝",
                    "distance": int(race["distance"] or 0),
                    "direction": race["direction"] if race["direction"] in {"右", "左", "直線"} else "右",
                    "track_condition": race["track_condition"] or "良",
                    "gate": gate_val,
                    "horse_number": number,
                    "horse": runner["horse"] or "不明",
                    "sex": runner["sex"] if runner["sex"] in {"牡", "牝", "セン"} else "牡",
                    "age": int(runner["age"] or 0),
                    "impost": runner.get("impost") or 55.0,
                    "jockey": runner["jockey"] or "不明",
                    "trainer": runner["trainer"] or master.get("trainer") or "不明",
                    "sire": master.get("sire") or "不明",
                    "prev_finish": None,
                    "running_style": runner["running_style"] or "先行",
                    "interval": "休み明け",
                    "ride_streak": "テン乗り",
                    "prev_speed_index": None,
                    "layoff_starts": 0,
                    "layoff_places": 0,
                    "distance_change": "同距離",
                    "popularity": int(runner["popularity"] or (bundle.odds.get(odds_key, {}).get("popularity") or 0)) if odds_key else 0,
                    "win_odds": (runner["win_odds"] or (bundle.odds.get(odds_key, {}).get("win_odds") or 0)) if odds_key else 0.0,
                    "best_course_time_sec": None,
                    "best_course_going": None,
                    "prev_margin_sec": None,
                    "prev_margin_label": None,
                }
            )
    rows.sort(key=lambda item: (item["race_id"], item["horse_number"], item["horse"]))
    return rows


def payout_rows_from_bundle(bundle: Bundle) -> list[dict]:
    rows: list[dict] = []
    for key, payout in bundle.payouts.items():
        year, mmdd, venue, race_no = key
        race = bundle.races.get(key)
        if race and race.get("date"):
            race_date = race["date"]
        elif len(mmdd) == 4 and year.isdigit():
            race_date = f"{year}-{mmdd[:2]}-{mmdd[2:]}"
        else:
            continue
        rows.append(
            {
                "id": f"{race_date}|{venue}|{int(race_no)}",
                "date": race_date,
                "quinella": payout.get("quinella") or [],
                "exacta": payout.get("exacta") or [],
                "trio": payout.get("trio") or [],
                "trifecta": payout.get("trifecta") or [],
                "scratches": [],
            }
        )
    return rows


def rows_from_bundle(bundle: Bundle) -> list[dict]:
    grouped: dict[str, list[dict]] = defaultdict(list)
    runners_in_race: dict[tuple, int] = defaultdict(int)
    for runner in bundle.runners.values():
        runners_in_race[runner["race_key"]] += 1
    for runner in bundle.runners.values():
        race = bundle.races.get(runner["race_key"])
        if not race or not race["date"] or race.get("venue_code") not in VENUES:
            continue
        master = bundle.horses.get(normalize_blood_id(str(runner.get("blood_id") or "")), {})
        payout = bundle.payouts.get(runner["race_key"], {"win": {}, "place": {}})
        finish = runner["finish"]
        win_payout = payout["win"].get(runner["umaban"], 0) if finish == 1 else 0
        place_payout = payout["place"].get(runner["umaban"], 0) if finish <= 3 else 0
        sire = master.get("sire") or "不明"
        broodmare = master.get("broodmare_sire") or "不明"
        owner_name = runner["owner_name"] or master.get("owner_name") or ""
        first_3f = race["first_3f"] if race["first_3f"] is not None else 35.0
        last_3f = runner["last_3f"] or race["race_last_3f"] or 35.0
        field_size = race["field_size"] or runners_in_race[runner["race_key"]]
        row = {
            "id": f"{race['date'].replace('-', '')}-{race['venue_code']}-{race['race_no']:02d}-{runner['umaban']:02d}",
            "date": race["date"],
            "race_name": official_race_name(race),
            "horse": runner["horse"] or "不明",
            "venue": race["venue"],
            "surface": race["surface"],
            "distance": race["distance"],
            "direction": race["direction"],
            "loop": race["loop"],
            "course_code": race["course_code"],
            "meeting_day": min(max(race["meeting_day"], 1), 12),
            "race_class": race["race_class"],
            "field_size": field_size or runner["umaban"],
            "sire": sire,
            "sire_line": sire_line(sire),
            "broodmare_sire": broodmare,
            "broodmare_sire_line": sire_line(broodmare),
            "farm": farm_label(master.get("farm_name") or ""),
            "sex": runner["sex"] or master.get("sex") or "牡",
            "age": runner["age"],
            "body_weight": runner["body_weight"],
            "weight_diff": runner["weight_diff"],
            "impost": runner.get("impost"),
            "prev_finish": None,
            "prev_surface": None,
            "finish_time_sec": runner["finish_time_sec"],
            "best_course_time_sec": None,
            "best_course_going": None,
            "prev_margin_sec": None,
            "prev_margin_label": None,
            "distance_change": "同距離",
            "interval": "休み明け",
            "jockey": runner["jockey"] or "不明",
            "jockey_change": "なし",
            "trainer": runner["trainer"] or master.get("trainer") or "不明",
            "center": runner["center"] or master.get("center") or "美浦",
            "owner": owner_type(owner_name),
            "gate": min(max(runner["gate"], 1), 8),
            "running_style": runner["running_style"],
            "popularity": runner["popularity"],
            "track_condition": race["track_condition"],
            "cushion": bundle.cushions.get(race["venue"]) if race["surface"] == "芝" else None,
            "first_3f": first_3f,
            "last_3f": last_3f,
            "lap_type": lap_type(race["first_3f"], last_3f),
            "pci": None,
            "pci3": None,
            "rpci": None,
            "finish": finish,
            "win_odds": runner["win_odds"],
            "place_odds": round(place_payout / 100, 1) if place_payout else 0.0,
            "win_payout": win_payout,
            "place_payout": place_payout,
            "_blood_id": runner["blood_id"],
            "_jockey_code": runner["jockey_code"],
            "_changed_in_race": runner["jockey_changed_in_race"],
            "_date_key": runner["date_key"],
            "_race_id": f"{race['date']}|{race['venue_code']}|{race['race_no']}",
            "_margin_code_sec": runner["margin_code_sec"],
            "_scratched": bool(runner.get("scratched")),
        }
        grouped[runner["blood_id"] or row["horse"]].append(row)

    payout_rows = payout_rows_from_bundle(bundle)
    payout_by_id = {row["id"]: row for row in payout_rows}
    bundle.runners.clear()
    bundle.races.clear()
    bundle.payouts.clear()
    bundle.horses.clear()

    ready: list[dict] = []
    scratched_rows: list[dict] = []
    for starts in grouped.values():
        starts.sort(key=lambda item: item["_date_key"])
        previous = None
        for row in starts:
            same = 0
            if previous:
                prev_date = previous["date"]
                cur_date = row["date"]
                days = _days_between(prev_date, cur_date)
                row["prev_finish"] = previous["finish"]
                row["prev_surface"] = previous["surface"]
                row["distance_change"] = distance_change(previous["distance"], row["distance"])
                row["interval"] = interval_label(days)
                same_rider = same_jockey_identity(
                    previous.get("_jockey_code") or "",
                    row.get("_jockey_code") or "",
                    previous.get("jockey") or "",
                    row.get("jockey") or "",
                )
                row["jockey_change"] = "なし" if same_rider else "あり"
                if same_rider:
                    same = int(previous.get("_same_jockey") or 0) + 1
            row["_same_jockey"] = same
            row["ride_streak"] = ride_streak_label(same, previous is not None)
            if row["_changed_in_race"]:
                row["jockey_change"] = "あり"
                row["ride_streak"] = "テン乗り"
                row["_same_jockey"] = 0
            if row.get("_scratched"):
                scratched_rows.append(row)
                continue
            previous = row
            ready.append(row)
    grouped.clear()
    gc.collect()
    enrich_times(ready + scratched_rows)
    linked = [(row.get("_race_id"), row) for row in scratched_rows]
    private = [key for key in (ready[0] if ready else scratched_rows[0]) if key.startswith("_")] if (ready or scratched_rows) else []
    for row in ready:
        for key in private:
            row.pop(key, None)
        fit_numeric(row)
    for race_id, row in linked:
        for key in private:
            row.pop(key, None)
        fit_numeric(row)
        if not race_id:
            continue
        target = payout_by_id.get(race_id)
        if target is None:
            target = {
                "id": race_id,
                "date": row["date"],
                "quinella": [],
                "exacta": [],
                "trio": [],
                "trifecta": [],
                "scratches": [],
            }
            payout_by_id[race_id] = target
        public = {key: row.get(key) for key in COLUMNS}
        target["scratches"].append(public)
    ready.sort(key=lambda item: (item["date"], item["id"]))
    bundle.exported_payouts = list(payout_by_id.values())
    return ready


def enrich_times(rows: list[dict]) -> None:
    by_race: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        race_id = row.get("_race_id")
        if race_id:
            by_race[race_id].append(row)
    winner_time: dict[str, float] = {}
    winner_gap: dict[str, float] = {}
    for race_id, members in by_race.items():
        timed = [item for item in members if isinstance(item.get("finish_time_sec"), (int, float))]
        winners = [item for item in timed if item.get("finish") == 1]
        if not winners:
            continue
        win = min(float(item["finish_time_sec"]) for item in winners)
        winner_time[race_id] = win
        others = sorted(float(item["finish_time_sec"]) for item in timed if item.get("finish") != 1)
        if others:
            winner_gap[race_id] = round(max(others[0] - win, 0), 1)
        elif isinstance(winners[0].get("_margin_code_sec"), (int, float)):
            winner_gap[race_id] = float(winners[0]["_margin_code_sec"])

    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        grouped[str(row.get("_blood_id") or row.get("horse"))].append(row)
    best: dict[tuple, tuple[float, str]] = {}
    for starts in grouped.values():
        starts.sort(key=lambda item: str(item.get("_date_key") or item.get("date") or ""))
        previous = None
        for row in starts:
            if previous and row.get("prev_margin_sec") is None:
                prev_race = previous.get("_race_id")
                if previous.get("finish") == 1:
                    gap = winner_gap.get(prev_race) if prev_race else None
                    if gap is None and isinstance(previous.get("_margin_code_sec"), (int, float)):
                        gap = float(previous["_margin_code_sec"])
                    if gap is not None:
                        row["prev_margin_sec"] = round(max(gap, 0), 1)
                else:
                    horse_time = previous.get("finish_time_sec")
                    win = winner_time.get(prev_race) if prev_race else None
                    if isinstance(horse_time, (int, float)) and win is not None:
                        row["prev_margin_sec"] = round(max(float(horse_time) - win, 0), 1)
                    elif isinstance(previous.get("_margin_code_sec"), (int, float)):
                        row["prev_margin_sec"] = round(float(previous["_margin_code_sec"]), 1)
                if isinstance(row.get("prev_margin_sec"), (int, float)) and not row.get("prev_margin_label"):
                    row["prev_margin_label"] = margin_label(int(previous.get("finish") or 0), float(row["prev_margin_sec"]))
            course_key = (str(row.get("_blood_id") or row.get("horse")), row.get("venue"), row.get("surface"), row.get("distance"))
            known = best.get(course_key)
            if known and row.get("best_course_time_sec") is None:
                row["best_course_time_sec"] = known[0]
                row["best_course_going"] = known[1]
            current = row.get("finish_time_sec")
            if isinstance(current, (int, float)) and (known is None or float(current) < known[0]):
                best[course_key] = (float(current), str(row.get("track_condition") or ""))
            previous = row
    apply_pci(rows)


def _days_between(left: str, right: str) -> int | None:
    try:
        from datetime import date

        start = date.fromisoformat(left)
        end = date.fromisoformat(right)
    except ValueError:
        return None
    return (end - start).days


def read_jv_path(path: Path) -> Bundle:
    bundle = Bundle()
    files = sorted(path.rglob("*")) if path.is_dir() else [path]
    for file in files:
        if not file.is_file():
            continue
        data = file.read_bytes()
        if b"\n" in data or b"\r" in data:
            for line in data.splitlines():
                bundle.add_bytes(line)
        else:
            bundle.add_bytes(data)
    return bundle


CSV_ALIASES = {
    "id": "id",
    "日付": "date",
    "開催年月日": "date",
    "レース名": "race_name",
    "競走名": "race_name",
    "馬名": "horse",
    "競馬場": "venue",
    "場所": "venue",
    "馬場": "surface",
    "芝ダ": "surface",
    "距離": "distance",
    "回り": "direction",
    "内外": "loop",
    "コース": "course_code",
    "コース区分": "course_code",
    "開催日目": "meeting_day",
    "クラス": "race_class",
    "競走条件": "race_class",
    "頭数": "field_size",
    "父": "sire",
    "種牡馬": "sire",
    "父系統": "sire_line",
    "母父": "broodmare_sire",
    "母父系統": "broodmare_sire_line",
    "生産者": "farm",
    "生産牧場": "farm",
    "性別": "sex",
    "馬齢": "age",
    "馬体重": "body_weight",
    "増減": "weight_diff",
    "前走着順": "prev_finish",
    "前走馬場": "prev_surface",
    "前走芝ダ": "prev_surface",
    "走破タイム": "finish_time_sec",
    "タイム": "finish_time_sec",
    "持ちタイム": "best_course_time_sec",
    "同コース持ちタイム": "best_course_time_sec",
    "持ちタイム馬場": "best_course_going",
    "前走着差": "prev_margin_sec",
    "前走着差表記": "prev_margin_label",
    "距離変化": "distance_change",
    "ローテ": "distance_change",
    "間隔": "interval",
    "騎手": "jockey",
    "乗り替わり": "jockey_change",
    "調教師": "trainer",
    "所属": "center",
    "馬主": "owner",
    "枠番": "gate",
    "脚質": "running_style",
    "人気": "popularity",
    "馬場状態": "track_condition",
    "クッション値": "cushion",
    "前半3F": "first_3f",
    "前3F": "first_3f",
    "上がり3F": "last_3f",
    "後3F": "last_3f",
    "ペース": "lap_type",
    "PCI": "pci",
    "PCI3": "pci3",
    "RPCI": "rpci",
    "着順": "finish",
    "単勝オッズ": "win_odds",
    "複勝オッズ": "place_odds",
    "単勝払戻": "win_payout",
    "単勝配当": "win_payout",
    "複勝払戻": "place_payout",
    "複勝配当": "place_payout",
    "血統登録番号": "_blood_id",
}


def read_csv_path(path: Path) -> list[dict]:
    files = sorted(path.rglob("*.csv")) if path.is_dir() else [path]
    raw_rows: list[dict] = []
    for file in files:
        blob = file.read_bytes()
        try:
            decoded = blob.decode("utf-8-sig")
        except UnicodeError:
            decoded = blob.decode("cp932")
        header = decoded.splitlines()[0] if decoded.splitlines() else ""
        if "馬名" not in header and "horse" not in header.lower() and not decoded.startswith("id,"):
            decoded = blob.decode("cp932")
        reader = csv.DictReader(decoded.splitlines())
        for source in reader:
            item = {alias: (source.get(header) or "").strip() for header, alias in CSV_ALIASES.items() if header in source}
            if not item.get("horse"):
                continue
            raw_rows.append(item)
    return normalize_csv_rows(raw_rows)


def _csv_int(value: str | None) -> int | None:
    if value is None or value == "":
        return None
    token = value.replace(",", "").replace("円", "").replace("+", "")
    if token in {"-", "初出走"}:
        return None
    return int(float(token))


def _csv_float(value: str | None) -> float | None:
    if value is None or value == "":
        return None
    return float(value.replace(",", ""))


def normalize_csv_rows(raw_rows: list[dict]) -> list[dict]:
    staged: list[dict] = []
    for index, source in enumerate(raw_rows, start=1):
        date = (source.get("date") or "").replace("/", "-")
        if len(date) == 8 and date.isdigit():
            date = f"{date[:4]}-{date[4:6]}-{date[6:8]}"
        sire = source.get("sire") or "不明"
        broodmare = source.get("broodmare_sire") or "不明"
        finish = _csv_int(source.get("finish")) or 0
        win_payout = _csv_int(source.get("win_payout")) or 0
        place_payout = _csv_int(source.get("place_payout")) or 0
        row = {
            "id": source.get("id") or f"CSV{index:06d}",
            "date": date,
            "race_name": source.get("race_name") or "未設定",
            "horse": source["horse"],
            "venue": source.get("venue") or "東京",
            "surface": source.get("surface") or "芝",
            "distance": _csv_int(source.get("distance")) or 0,
            "direction": source.get("direction") or "右",
            "loop": source.get("loop") or None,
            "course_code": course_letter(source.get("course_code") or "A"),
            "meeting_day": _csv_int(source.get("meeting_day")) or 1,
            "race_class": source.get("race_class") or "OP",
            "field_size": _csv_int(source.get("field_size")) or 1,
            "sire": sire,
            "sire_line": source.get("sire_line") or sire_line(sire),
            "broodmare_sire": broodmare,
            "broodmare_sire_line": source.get("broodmare_sire_line") or sire_line(broodmare),
            "farm": source.get("farm") or "その他",
            "sex": source.get("sex") or "牡",
            "age": _csv_int(source.get("age")) or 0,
            "body_weight": _csv_int(source.get("body_weight")) or 0,
            "weight_diff": _csv_int(source.get("weight_diff")) or 0,
            "prev_finish": _csv_int(source.get("prev_finish")),
            "prev_surface": source.get("prev_surface") or None,
            "finish_time_sec": _csv_float(source.get("finish_time_sec")),
            "best_course_time_sec": _csv_float(source.get("best_course_time_sec")),
            "best_course_going": source.get("best_course_going") or None,
            "prev_margin_sec": _csv_float(source.get("prev_margin_sec")),
            "prev_margin_label": source.get("prev_margin_label") or None,
            "distance_change": source.get("distance_change") or "同距離",
            "interval": source.get("interval") or "休み明け",
            "jockey": source.get("jockey") or "不明",
            "jockey_change": source.get("jockey_change") or "なし",
            "trainer": source.get("trainer") or "不明",
            "center": source.get("center") or "美浦",
            "owner": source.get("owner") or owner_type(source.get("owner") or ""),
            "gate": _csv_int(source.get("gate")) or 1,
            "running_style": source.get("running_style") or "先行",
            "popularity": _csv_int(source.get("popularity")) or 1,
            "track_condition": source.get("track_condition") or "良",
            "cushion": _csv_float(source.get("cushion")),
            "first_3f": _csv_float(source.get("first_3f")) or 35.0,
            "last_3f": _csv_float(source.get("last_3f")) or 35.0,
            "lap_type": source.get("lap_type") or "ミドルペース",
            "pci": _csv_float(source.get("pci")),
            "pci3": _csv_float(source.get("pci3")),
            "rpci": _csv_float(source.get("rpci")),
            "finish": finish,
            "win_odds": _csv_float(source.get("win_odds")) or 0.0,
            "place_odds": _csv_float(source.get("place_odds")) or (round(place_payout / 100, 1) if place_payout else 0.0),
            "win_payout": win_payout,
            "place_payout": place_payout,
            "_blood_id": source.get("_blood_id") or source["horse"],
            "_jockey_code": source.get("jockey") or "",
            "_changed_in_race": source.get("jockey_change") == "あり",
            "_date_key": date.replace("-", ""),
            "_race_id": f"{date}|{source.get('venue') or ''}|{source.get('race_name') or ''}|{source.get('distance') or ''}",
            "_margin_code_sec": None,
        }
        if source.get("farm") in {"ノーザンF", "社台F", "その他"}:
            row["farm"] = source["farm"]
        elif source.get("farm"):
            row["farm"] = farm_label(source["farm"])
        if source.get("owner") not in {"個人", "クラブ", "法人"} and source.get("owner"):
            row["owner"] = owner_type(source["owner"])
        staged.append(row)
    rows = _rotate_csv(staged) if any(
        item.get("prev_finish") is None and item.get("distance_change") in {None, "", "同距離"} for item in staged
    ) else staged
    enrich_times(rows)
    return [{key: row.get(key) for key in COLUMNS} for row in rows]


def _rotate_csv(staged: list[dict]) -> list[dict]:
    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in staged:
        grouped[row["_blood_id"]].append(row)
    ready: list[dict] = []
    for starts in grouped.values():
        starts.sort(key=lambda item: item["_date_key"])
        previous = None
        for row in starts:
            if previous and row["prev_finish"] is None:
                row["prev_finish"] = previous["finish"]
                if not row.get("prev_surface"):
                    row["prev_surface"] = previous["surface"]
                row["distance_change"] = distance_change(previous["distance"], row["distance"])
                row["interval"] = interval_label(_days_between(previous["date"], row["date"]))
                if not same_jockey_identity(
                    previous.get("_jockey_code") or "",
                    row.get("_jockey_code") or "",
                    previous.get("jockey") or "",
                    row.get("jockey") or "",
                ):
                    row["jockey_change"] = "あり"
            previous = row
            ready.append(row)
    return ready


def build_test_records() -> list[bytes]:
    horses = [
        ("2022000101", "翠蹄テスト", "1", "ディープインパクト", "サンデーサイレンス", "ノーザンファーム", "川田将雅", "01001", "友道康夫", "1", "個人馬主"),
        ("2022000102", "翠風テスト", "2", "キングカメハメハ", "フレンチデピュティ", "社台ファーム", "戸崎圭太", "01002", "堀宣行", "1", "翠蹄クラブ"),
        ("2022000103", "翠光テスト", "1", "モーリス", "キングマンボ", "社台ファーム", "松山弘平", "01003", "矢作芳人", "2", "翠蹄レーシング"),
        ("2022000104", "翠雷テスト", "3", "ハービンジャー", "ブライアンズタイム", "小牧場", "横山武史", "01004", "木村哲也", "1", "翠蹄ファーム"),
        ("2022000105", "翠雨テスト", "2", "エピファネイア", "ステイゴールド", "ノーザンファーム", "岩田望来", "01005", "友道康夫", "2", "個人馬主"),
    ]
    races = [
        ("2026", "0110", "05", 11, "翠蹄模擬未勝利", 1600, "12", "A ", 2, "703", 348, 352, "1"),
        ("2026", "0131", "05", 11, "翠蹄模擬1勝", 1800, "17", "B ", 5, "005", 362, 348, "1"),
    ]
    finishes = [
        [1, 2, 3, 5, 8],
        [4, 1, 6, 3, 2],
    ]
    records: list[bytes] = []
    for blood, name, sex, sire, bms, farm, _jockey, _code, trainer, center, owner in horses:
        um = new_record("UM", UM_LEN)
        put_num(um, 3, 1, 1)
        put_text(um, 12, 10, blood)
        put_text(um, 201, 1, sex)
        put_text(um, 205 + 10, 36, sire)
        put_text(um, 205 + 4 * 46 + 10, 36, bms)
        put_text(um, 849, 1, center)
        put_text(um, 855, 8, trainer)
        put_text(um, 891, 72, farm)
        put_text(um, 989, 64, owner)
        records.append(bytes(um))

    for race_index, (year, mmdd, venue, race_no, name, distance, track, course, day, condition, first3, last3, baba) in enumerate(races):
        ra = new_record("RA", RA_LEN)
        put_num(ra, 3, 1, 7)
        put_text(ra, 12, 4, year)
        put_text(ra, 16, 4, mmdd)
        put_text(ra, 20, 2, venue)
        put_num(ra, 24, 2, day)
        put_num(ra, 26, 2, race_no)
        put_text(ra, 33, 60, name)
        put_text(ra, 615, 1, " ")
        put_text(ra, 635, 3, condition)
        put_num(ra, 698, 4, distance)
        put_text(ra, 706, 2, track)
        put_text(ra, 710, 2, course)
        put_num(ra, 884, 2, 5)
        put_text(ra, 889, 1, baba)
        put_text(ra, 890, 1, baba)
        put_num(ra, 970, 3, first3)
        put_num(ra, 976, 3, last3)
        records.append(bytes(ra))

        hr = new_record("HR", HR_LEN)
        put_num(hr, 3, 1, 2)
        put_text(hr, 12, 4, year)
        put_text(hr, 16, 4, mmdd)
        put_text(hr, 20, 2, venue)
        put_num(hr, 26, 2, race_no)
        order = finishes[race_index]
        winner = order.index(1) + 1
        put_num(hr, 103, 2, winner)
        put_num(hr, 105, 9, 320 + race_index * 50)
        if race_index == 0:
            second = order.index(2) + 1
            third = order.index(3) + 1
            put_text(hr, 246, 4, f"{winner:02d}{second:02d}")
            put_num(hr, 250, 9, 4560)
            put_text(hr, 454, 4, f"{winner:02d}{second:02d}")
            put_num(hr, 458, 9, 8900)
            put_text(hr, 550, 6, f"{winner:02d}{second:02d}{third:02d}")
            put_num(hr, 556, 9, 12340)
            put_text(hr, 604, 6, f"{winner:02d}{second:02d}{third:02d}")
            put_num(hr, 610, 9, 45670)
        place_slots = [index + 1 for index, place in enumerate(order) if place <= 3]
        for slot, horse_no in enumerate(place_slots):
            base = 142 + slot * 13
            put_num(hr, base, 2, horse_no)
            put_num(hr, base + 2, 9, 140 + place_slots.index(horse_no) * 30)
        records.append(bytes(hr))

        for horse_index, (blood, name, sex, _sire, _bms, _farm, jockey, jockey_code, trainer, center, owner) in enumerate(horses):
            se = new_record("SE", SE_LEN)
            put_num(se, 3, 1, 7)
            put_text(se, 12, 4, year)
            put_text(se, 16, 4, mmdd)
            put_text(se, 20, 2, venue)
            put_num(se, 24, 2, day)
            put_num(se, 26, 2, race_no)
            put_num(se, 28, 1, horse_index + 1)
            put_num(se, 29, 2, horse_index + 1)
            put_text(se, 31, 10, blood)
            put_text(se, 41, 36, name)
            put_text(se, 79, 1, sex)
            put_num(se, 83, 2, 4)
            put_text(se, 85, 1, center)
            put_text(se, 91, 8, trainer)
            put_text(se, 105, 64, owner)
            code = "01009" if race_index == 1 and horse_index == 1 else jockey_code
            jockey_name = "丹内祐次" if code == "01009" else jockey
            put_text(se, 297, 5, code)
            put_text(se, 307, 8, jockey_name)
            put_num(se, 325, 3, 470 + horse_index)
            put_text(se, 328, 1, "+" if horse_index % 2 == 0 else "-")
            put_num(se, 329, 3, 4)
            put_num(se, 335, 2, finishes[race_index][horse_index])
            clock = ["1338", "1340", "1343", "1350", "1362"][horse_index]
            if race_index == 1:
                clock = ["1412", "1404", "1420", "1408", "1406"][horse_index]
            put_text(se, 339, 4, clock)
            put_num(se, 358, 2, horse_index + 1)
            put_num(se, 360, 4, 32 + horse_index * 15)
            put_num(se, 364, 2, horse_index + 1)
            put_num(se, 391, 3, 340 + horse_index)
            put_text(se, 553, 1, str((horse_index % 4) + 1))
            records.append(bytes(se))
    return records


def test_rows() -> list[dict]:
    bundle = Bundle()
    for record in build_test_records():
        bundle.add_bytes(record)
    rows = rows_from_bundle(bundle)
    payout = next((item for item in bundle.exported_payouts if item["id"] == "2026-01-10|05|11"), None)
    if (
        not payout
        or payout["quinella"] != [{"horses": [1, 2], "payout": 4560}]
        or payout["exacta"] != [{"horses": [1, 2], "payout": 8900}]
        or payout["trio"] != [{"horses": [1, 2, 3], "payout": 12340}]
        or payout["trifecta"] != [{"horses": [1, 2, 3], "payout": 45670}]
    ):
        raise RuntimeError(f"馬連・馬単・3連複・3連単の払戻を読めませんでした（{payout}）。")
    if len(rows) != 10:
        raise RuntimeError(f"模擬データが10走になりませんでした（{len(rows)}走）。")
    for index, row in enumerate(rows, start=1):
        row["id"] = f"JVTEST{index:02d}"
    second = next(row for row in rows if row["horse"] == "翠風テスト" and row["date"] == "2026-01-31")
    if second["interval"] != "中2週" or second["distance_change"] != "距離延長" or second["jockey_change"] != "あり":
        raise RuntimeError("前走からの間隔・距離・乗り替わりを組み立てられませんでした。")
    if second.get("prev_surface") != "芝":
        raise RuntimeError(f"前走馬場種別を組み立てられませんでした（{second.get('prev_surface')}）。")
    if second["ride_streak"] != "テン乗り":
        raise RuntimeError("乗り替わりをテン乗りにできませんでした。")
    continued = next(row for row in rows if row["horse"] == "翠蹄テスト" and row["date"] == "2026-01-31")
    if continued["ride_streak"] != "継続2戦目":
        raise RuntimeError("継続騎乗を継続2戦目にできませんでした。")
    if second["sire_line"] != "キングカメハメハ系" or second["farm"] != "社台F":
        raise RuntimeError("血統または生産牧場の整形に失敗しました。")
    winner = next(row for row in rows if row["date"] == "2026-01-10" and row["finish"] == 1)
    if winner["win_payout"] <= 0 or winner["place_payout"] <= 0:
        raise RuntimeError("単勝・複勝の払戻を組み立てられませんでした。")
    if winner["finish_time_sec"] != 93.8:
        raise RuntimeError(f"走破タイムを読めませんでした（{winner['finish_time_sec']}）。")
    again = next(row for row in rows if row["horse"] == "翠蹄テスト" and row["date"] == "2026-01-31")
    if again["prev_margin_sec"] != 0.2 or again["prev_margin_label"] != "+0.2秒(1馬身)":
        raise RuntimeError(f"前走着差を計算できませんでした（{again['prev_margin_sec']} {again['prev_margin_label']}）。")
    if again["best_course_time_sec"] is not None:
        raise RuntimeError("距離が違う前走を同コースの持ちタイムにしてしまいました。")
    if winner["pci"] != 52.8 or winner["rpci"] != 52.8 or not isinstance(winner["pci3"], float):
        raise RuntimeError(f"PCIを計算できませんでした（pci={winner['pci']} pci3={winner['pci3']} rpci={winner['rpci']}）。")
    return rows


def shift_years(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year - years)
    except ValueError:
        return day.replace(year=day.year - years, day=28)


def rolling_start(years: int, today: date | None = None) -> str:
    return shift_years(today or date.today(), years).strftime("%Y%m%d")


def iso_from_ymd(ymd: str) -> str:
    return f"{ymd[0:4]}-{ymd[4:6]}-{ymd[6:8]}"


def next_day(ymd: str) -> str:
    current = date(int(ymd[0:4]), int(ymd[4:6]), int(ymd[6:8]))
    return date.fromordinal(current.toordinal() + 1).strftime("%Y%m%d")


def resolve_window(from_date: str, today: date | None = None) -> tuple[str, str, str]:
    flat = rolling_start(FLAT_YEARS, today)
    stakes = rolling_start(STAKES_YEARS, today)
    requested = from_date or stakes
    if len(requested) != 8 or not requested.isdigit():
        raise RuntimeError("--from は YYYYMMDD で指定してください。")
    if requested < stakes:
        print(f"--from {requested} は重賞の保持期間（{STAKES_YEARS}年）より前です。開始日を {stakes} に合わせます。")
        requested = stakes
    return requested, flat, stakes


def keep_in_range(rows: list[dict], read_ymd: str, flat_ymd: str, stakes_ymd: str, end_ymd: str) -> list[dict]:
    read_from = iso_from_ymd(read_ymd)
    flat_from = iso_from_ymd(flat_ymd)
    stakes_from = iso_from_ymd(stakes_ymd)
    end = iso_from_ymd(end_ymd) if end_ymd else ""
    jra_venues = set(VENUES.values())
    kept = []
    skipped_non_jra = 0
    for row in rows:
        venue = str(row.get("venue") or "").strip()
        if venue not in jra_venues:
            skipped_non_jra += 1
            continue
        raw = str(row.get("date") or "")[:10]
        floor = stakes_from if row.get("race_class") == STAKES_CLASS else flat_from
        if read_from > floor:
            floor = read_from
        if len(raw) < 10 or raw < floor:
            continue
        if end and raw > end:
            continue
        kept.append(row)
    if skipped_non_jra:
        print(f"JRA中央10場以外の {skipped_non_jra} 走は登録対象から除外しました。")
    return kept


def _cp1252_translate():
    """JV-Link の BSTR は Shift_JIS の各バイトを CP1252 の文字として返す。"""
    mapping: dict[str, str] = {}
    for index in range(256):
        try:
            char = bytes([index]).decode("cp1252")
        except UnicodeDecodeError:
            char = chr(index)
        mapping[char] = chr(index)
    return str.maketrans(mapping)


_CP1252_TRANS = _cp1252_translate()


def jv_text_to_bytes(buff, size: int) -> bytes:
    text = buff if isinstance(buff, str) else str(buff or "")
    if isinstance(size, int) and size > 0:
        text = text[:size]
    try:
        return text.translate(_CP1252_TRANS).encode("latin-1")
    except UnicodeEncodeError:
        return text.encode("cp932", errors="ignore")


VENUE_CODE_BY_NAME = {name: code for code, name in VENUES.items()}


def race_keys_from_upcoming(rows: list[dict]) -> list[str]:
    """upcoming_races 行の race_id (YYYY-MM-DD|場名|R) を 0B31 用 YYYYMMDDVVRR キーへ変換。"""
    keys: set[str] = set()
    for row in rows:
        rid = str(row.get("race_id") or "")
        parts = rid.split("|")
        if len(parts) != 3:
            continue
        ymd = parts[0].replace("-", "")
        vcode = VENUE_CODE_BY_NAME.get(parts[1])
        rno = int(parts[2]) if parts[2].isdigit() else 0
        if len(ymd) == 8 and vcode and 1 <= rno <= 12:
            keys.add(f"{ymd}{vcode}{rno:02d}")
    return sorted(keys)


JV_BUSY_CODES = frozenset({-202, -301, -302, -303, -401, -402, -403, -504})
SUPABASE_RETRY_HTTP_CODES = frozenset({408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530})
SUPABASE_UPSERT_CHUNK_SIZE = 80
FAST_SNAPSHOT_PATH = ROOT / "src" / "data" / "fast-race-cards-snapshot.json"
LATEST_AI_PREDICTIONS_PATH = ROOT / "ml" / "artifacts" / "latest_upcoming_predictions.json"
_LAST_LIVE_DB_ABORTED = False


def urlopen_with_retry(
    request: urllib.request.Request,
    *,
    timeout: int = 45,
    max_attempts: int = 5,
    base_delay: float = 2.0,
    max_delay: float = 16.0,
    label: str = "Supabase",
) -> bytes:
    """一時的なネットワーク障害（DNS/getaddrinfo・WinError 10053・5xx・タイムアウト）に対し指数バックオフで自動リトライする。"""
    last_error: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            retryable = error.code in SUPABASE_RETRY_HTTP_CODES or 500 <= error.code <= 599
            if retryable and attempt < max_attempts:
                delay = min(max_delay, base_delay * (2 ** (attempt - 1)))
                print(
                    f"{label} が一時エラー（HTTP {error.code}）を返しました。"
                    f"{delay:.0f}秒待機して再試行します（{attempt}/{max_attempts - 1}）..."
                )
                try:
                    error.read()
                except Exception:
                    pass
                time.sleep(delay)
                last_error = error
                continue
            raise
        except (
            urllib.error.URLError,
            TimeoutError,
            ConnectionError,
            socket.gaierror,
            http.client.HTTPException,
            OSError,
        ) as error:
            last_error = error
            if attempt < max_attempts:
                delay = min(max_delay, base_delay * (2 ** (attempt - 1)))
                print(
                    f"{label} 通信タイムアウト・一時障害（{error}）。"
                    f"{delay:.0f}秒待機して再試行します（{attempt}/{max_attempts - 1}）..."
                )
                time.sleep(delay)
                continue
            raise
    if last_error is not None:
        raise last_error
    raise RuntimeError(f"{label} のリクエストに失敗しました。")


def jv_rt_open_with_retry(
    jv: object,
    dataspec: str,
    key: str,
    *,
    max_attempts: int = 3,
    base_delay: float = 2.0,
) -> int:
    """JV-Link JVRTOpen の一時ビジー・準備中エラーに対し安全に待機・再試行する。"""
    opened = -1
    for attempt in range(1, max_attempts + 1):
        try:
            opened = jv.JVRTOpen(dataspec, key)  # type: ignore[attr-defined]
        except Exception as error:
            try:
                jv.JVClose()  # type: ignore[attr-defined]
            except Exception:
                pass
            if attempt < max_attempts:
                delay = base_delay * (2 ** (attempt - 1))
                print(f"JVRTOpen({dataspec}, {key}) COM一時ビジー（{error}）。{delay:.0f}秒後に再試行します...")
                time.sleep(delay)
                continue
            return -999
        if opened in JV_BUSY_CODES and attempt < max_attempts:
            try:
                jv.JVClose()  # type: ignore[attr-defined]
            except Exception:
                pass
            delay = base_delay * (2 ** (attempt - 1))
            print(f"JVRTOpen({dataspec}, {key}) 一時ビジー（コード {opened}）。{delay:.0f}秒後に再試行します...")
            time.sleep(delay)
            continue
        return opened
    return opened


def jv_open_with_retry(
    jv: object,
    dataspec: str,
    from_time: str,
    option: int,
    *,
    max_attempts: int = 3,
    base_delay: float = 2.0,
) -> tuple[int, int, int]:
    """JV-Link JVOpen の一時ビジー・準備中エラーに対し安全に待機・再試行する。"""
    opened = -1
    read_count = 0
    download_count = 0
    for attempt in range(1, max_attempts + 1):
        try:
            res = jv.JVOpen(dataspec, from_time, option, 0, 0, "")  # type: ignore[attr-defined]
            opened = res[0] if isinstance(res, tuple) else res
            read_count = res[1] if isinstance(res, tuple) and len(res) > 1 else 0
            download_count = res[2] if isinstance(res, tuple) and len(res) > 2 else 0
        except Exception as error:
            try:
                jv.JVClose()  # type: ignore[attr-defined]
            except Exception:
                pass
            if attempt < max_attempts:
                delay = base_delay * (2 ** (attempt - 1))
                print(f"JVOpen({dataspec}) COM一時ビジー（{error}）。{delay:.0f}秒後に再試行します...")
                time.sleep(delay)
                continue
            raise
        if opened in JV_BUSY_CODES and attempt < max_attempts:
            try:
                jv.JVClose()  # type: ignore[attr-defined]
            except Exception:
                pass
            delay = base_delay * (2 ** (attempt - 1))
            print(f"JVOpen({dataspec}) 一時ビジー（コード {opened}）。{delay:.0f}秒後に再試行します...")
            time.sleep(delay)
            continue
        return opened, read_count, download_count
    return opened, read_count, download_count


def fetch_realtime_o1_odds(jv: object, bundle: Bundle, race_keys: list[str]) -> int:
    """JV-Link 0B31 (単複オッズ O1) をレース単位で取得し bundle.odds へ格納する。"""
    loaded_races = 0
    for rkey in race_keys:
        try:
            opened = jv_rt_open_with_retry(jv, "0B31", rkey)
            if opened != 0:
                jv.JVClose()
                continue
            while True:
                r = jv.JVRead("", 110000, "")
                code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
                if code == 0:
                    break
                if code == -1:
                    jv.JVSkip()
                    continue
                if code == -3:
                    time.sleep(0.15)
                    continue
                if code < 0:
                    break
                text = buff if isinstance(buff, str) else str(buff or "")
                if text[:2] == "O1":
                    bundle.add_bytes(jv_text_to_bytes(text, code))
                    loaded_races += 1
            jv.JVClose()
        except Exception:
            try:
                jv.JVClose()
            except Exception:
                pass
            continue
    if loaded_races > 0:
        print(f"0B31 単勝オッズ: {loaded_races} レース / {len(bundle.odds)} 頭分を取得しました。")
    else:
        print(f"0B31 単勝オッズ: 対象 {len(race_keys)} レースからはまだ取れていません。")
    return loaded_races


def read_jvlink(
    open_from: str,
    race_from: str,
    to_date: str | None,
    setup: bool,
    weights_only: bool = False,
    target_race_keys: list[str] | None = None,
) -> Bundle:
    try:
        import win32com.client
    except ImportError as error:
        raise RuntimeError("JV-Link から直接読むには pywin32 が必要です。手順書のインストールを先に実行してください。") from error

    from_time = f"{open_from}000000"
    option = 1 if weights_only else 3 if setup else 1
    jv = win32com.client.Dispatch("JVDTLab.JVLink")
    init_code = jv.JVInit("UNKNOWN")
    if init_code != 0:
        raise RuntimeError(f"JVInit が失敗しました（コード {init_code}）。JV-Link の利用キー設定を確認してください。")

    bundle = Bundle()
    # 速報の場合は 0B11 (速報馬体重), 0B14 (速報開催情報/天候馬場/取消/騎手変更), 0B12 (速報レース情報/成績確定後/払戻)
    dataspecs = ("0B11", "0B14", "0B12") if weights_only else ("RACE", "DIFF")
    allowed = {"WH", "WE", "AV", "JC", "RA", "SE", "HR"} if weights_only else {"RA", "SE", "HR", "UM", "WH", "WE", "AV", "JC"}

    # 日付リストを生成 (YYYYMMDD)
    try:
        start_d = datetime.strptime(race_from, "%Y%m%d").date()
        end_d = datetime.strptime(to_date or race_from, "%Y%m%d").date()
        day_count = (end_d - start_d).days + 1
        race_days = [(start_d + timedelta(days=i)).strftime("%Y%m%d") for i in range(max(1, day_count))]
    except ValueError:
        race_days = [race_from]

    for dataspec in dataspecs:
        is_rt = dataspec.startswith("0B")
        if is_rt:
            for day in race_days:
                opened = jv_rt_open_with_retry(jv, dataspec, day)
                if opened == -1:
                    jv.JVClose()
                    continue
                if dataspec == "0B14":
                    bundle.saw_meeting = True
                if opened != 0:
                    jv.JVClose()
                    print(f"JVRTOpen({dataspec}, {day}) は該当なしまたは失敗（コード {opened}）。スキップします。")
                    continue
                print(f"JVRTOpen({dataspec}, {day}) を開きました。")
                kept = 0
                while True:
                    r = jv.JVRead("", 110000, "")
                    code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
                    if code == 0:
                        break
                    if code == -1:
                        jv.JVSkip()
                        continue
                    if code == -3:
                        time.sleep(0.25)
                        continue
                    if code < 0:
                        jv.JVClose()
                        raise RuntimeError(f"JVRead が失敗しました（コード {code}）。")
                    text = buff if isinstance(buff, str) else str(buff or "")
                    if text[:2] not in allowed:
                        continue
                    raw = jv_text_to_bytes(text, code)
                    kind = raw[:2].decode("ascii", errors="ignore")
                    if kind in allowed:
                        bundle.add_bytes(raw)
                        if kind == "HR":
                            race_id = hr_race_id(raw)
                            tickets = read_hr_tickets(raw)
                            if race_id and tickets:
                                bundle.confirmed_tickets[race_id] = tickets
                        kept += 1
                jv.JVClose()
                print(f"{dataspec} ({day}): {kept} レコードを読みました。")
        else:
            opened, read_count, download_count = jv_open_with_retry(jv, dataspec, from_time, option)
            if opened == -1:
                print(f"JVOpen({dataspec}) に該当データはありません。")
                jv.JVClose()
                continue
            if dataspec == "0B14":
                bundle.saw_meeting = True
            if opened != 0:
                jv.JVClose()
                raise RuntimeError(f"JVOpen({dataspec}) が失敗しました（コード {opened}）。")
            print(f"JVOpen({dataspec}) を開きました。読み込み {read_count} 件、新規 {download_count} 件。")
            kept = 0
            while True:
                r = jv.JVRead("", 110000, "")
                code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
                if code == 0:
                    break
                if code == -1:
                    jv.JVSkip()
                    continue
                if code == -3:
                    time.sleep(0.25)
                    continue
                if code < 0:
                    jv.JVClose()
                    raise RuntimeError(f"JVRead が失敗しました（コード {code}）。")
                text = buff if isinstance(buff, str) else str(buff or "")
                if text[:2] not in allowed:
                    continue
                raw = jv_text_to_bytes(text, code)
                kind = raw[:2].decode("ascii", errors="ignore")
                if kind in {"RA", "SE", "HR", "WH", "WE", "AV", "JC"} and len(raw) >= 19:
                    ymd = text_of(strip_newline(raw), 12, 8)
                    if ymd.isdigit() and (ymd < race_from or (to_date and ymd > to_date)):
                        continue
                if kind in allowed:
                    bundle.add_bytes(raw)
                    if kind == "HR":
                        race_id = hr_race_id(raw)
                        tickets = read_hr_tickets(raw)
                        if race_id and tickets:
                            bundle.confirmed_tickets[race_id] = tickets
                    kept += 1
            jv.JVClose()
            print(f"{dataspec}: {kept} レコードを読みました。")

    # JRA公式馬場情報からクッション値と含水率を取得
    cushions, moistures = fetch_jra_cushion_and_moist()
    bundle.cushions = cushions
    bundle.moistures = moistures
    if cushions or moistures:
        print(f"JRA公式馬場情報: クッション値 {len(cushions)} 場、含水率 {len(moistures)} 場を取得しました。")

    # 発売中の単勝オッズ・人気順を 0B31 (O1) から取得
    if weights_only:
        o1_keys = list(target_race_keys or [])
        if not o1_keys:
            o1_keys = [f"{d}{vc}{rn:02d}" for d in race_days for vc in VENUES for rn in range(1, 13)]
        fetch_realtime_o1_odds(jv, bundle, o1_keys)
    else:
        card_keys = sorted(
            {
                f"{r['date_key']}{r['race_key'][2]}{int(r['race_key'][3]):02d}"
                for r in list(bundle.cards.values()) + list(bundle.runners.values())
                if r.get("date_key") and r.get("race_key")
            }
        )
        if card_keys and len(card_keys) <= 120:
            fetch_realtime_o1_odds(jv, bundle, card_keys)

    if not weights_only:
        fill_card_masters(jv, bundle, race_from or open_from)
    return bundle


def fill_card_masters(jv: object, bundle: Bundle, anchor: str) -> None:
    """出走馬の父が DIFF の古いマスタに無いとき、DIFN の競走馬マスタから補う。"""
    needed: set[str] = set()
    for runner in list(bundle.cards.values()) + list(bundle.runners.values()):
        blood = str(runner.get("blood_id") or "")
        if not blood.strip("0"):
            continue
        known = str(bundle.horses.get(blood, {}).get("sire") or "")
        if not known or known == "不明":
            needed.add(blood)
    if not needed:
        return
    start = anchor if len(anchor) == 8 and anchor.isdigit() else "20230101"
    try:
        from datetime import datetime, timedelta

        start = (datetime.strptime(start, "%Y%m%d") - timedelta(days=1500)).strftime("%Y%m%d")
    except ValueError:
        start = "20220101"
    before = len(needed)
    for dataspec in ("DIFN", "DIFF"):
        if not needed:
            break
        res = jv.JVOpen(dataspec, f"{start}000000", 1, 0, 0, "")  # type: ignore[attr-defined]
        opened = res[0] if isinstance(res, tuple) else res
        if opened == -1:
            print(f"JVOpen({dataspec}) に種牡馬マスタはありません。")
            jv.JVClose()  # type: ignore[attr-defined]
            continue
        if opened != 0:
            print(f"JVOpen({dataspec}) をスキップしました（コード {opened}）。")
            jv.JVClose()  # type: ignore[attr-defined]
            continue
        seen = 0
        while needed:
            r = jv.JVRead("", 110000, "")  # type: ignore[attr-defined]
            code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
            if code == 0:
                break
            if code == -1:
                jv.JVSkip()  # type: ignore[attr-defined]
                continue
            if code == -3:
                time.sleep(0.25)
                continue
            if code < 0:
                print(f"種牡馬マスタの読み込みを中断しました（コード {code}）。")
                break
            text = buff if isinstance(buff, str) else str(buff or "")
            if text[:2] != "UM":
                continue
            raw = strip_newline(jv_text_to_bytes(text, code))
            blood = text_of(raw, 12, 10)
            if blood not in needed:
                seen += 1
                continue
            bundle.add_bytes(raw)
            sire = str(bundle.horses.get(blood, {}).get("sire") or "")
            if sire and sire != "不明":
                needed.discard(blood)
            seen += 1
            if seen % 20000 == 0:
                print(f"{dataspec} を {seen} 件読み、未確定の父は {len(needed)} 頭です。")
        jv.JVClose()  # type: ignore[attr-defined]
        print(f"{dataspec}: 種牡馬マスタを {seen} 件確認しました。")
    print(f"父馬名を {before - len(needed)} 頭で確定し、{len(needed)} 頭は成績側の父名で補います。")


def _ticket(kind: str, combo: str, payout: int | None, popularity: int | None) -> dict | None:
    if not combo or not payout or payout <= 0:
        return None
    return {
        "type": kind,
        "combo": combo,
        "payout": payout,
        "popularity": popularity if popularity and popularity > 0 else None,
    }


def _pair_combo(raw: bytes, pos: int, digits: int, ordered: bool) -> str:
    token = field(raw, pos, digits).decode("ascii", errors="ignore")
    horses: list[str] = []
    for offset in range(0, digits, 2):
        part = token[offset : offset + 2]
        if not part.isdigit() or int(part) <= 0:
            return ""
        horses.append(str(int(part)))
    return ("→" if ordered else "-").join(horses)


def read_hr_tickets(raw: bytes) -> list[dict]:
    """確定払戻。データ区分 1（速報）と 2（月曜成績）だけ。既存の成績用パーサは使わない。"""
    raw = strip_newline(raw)
    if text_of(raw, 3, 1) not in {"1", "2"}:
        return []
    tickets: list[dict] = []

    def add(item: dict | None) -> None:
        if item:
            tickets.append(item)

    for index in range(3):
        base = 103 + index * 13
        number = int_of(raw, base, 2) or 0
        add(_ticket("単勝", str(number) if number else "", int_of(raw, base + 2, 9), int_of(raw, base + 11, 2)))
    for index in range(5):
        base = 142 + index * 13
        number = int_of(raw, base, 2) or 0
        add(_ticket("複勝", str(number) if number else "", int_of(raw, base + 2, 9), int_of(raw, base + 11, 2)))
    for index in range(3):
        base = 207 + index * 13
        token = field(raw, base, 2).decode("ascii", errors="ignore")
        combo = ""
        if len(token) == 2 and token[0].isdigit() and token[1].isdigit() and token[0] != "0" and token[1] != "0":
            combo = f"{int(token[0])}-{int(token[1])}"
        add(_ticket("枠連", combo, int_of(raw, base + 2, 9), int_of(raw, base + 11, 2)))
    for kind, start, count, ordered in (
        ("馬連", 246, 3, False),
        ("ワイド", 294, 7, False),
        ("馬単", 454, 6, True),
    ):
        for index in range(count):
            base = start + index * 16
            add(_ticket(kind, _pair_combo(raw, base, 4, ordered), int_of(raw, base + 4, 9), int_of(raw, base + 13, 3)))
    for index in range(3):
        base = 550 + index * 18
        add(_ticket("3連複", _pair_combo(raw, base, 6, False), int_of(raw, base + 6, 9), int_of(raw, base + 15, 3)))
    for index in range(6):
        base = 604 + index * 19
        add(_ticket("3連単", _pair_combo(raw, base, 6, True), int_of(raw, base + 6, 9), int_of(raw, base + 15, 4)))
    return tickets


def hr_race_id(raw: bytes) -> str:
    raw = strip_newline(raw)
    year = text_of(raw, 12, 4)
    mmdd = text_of(raw, 16, 4)
    venue = VENUES.get(text_of(raw, 20, 2), "")
    race_no = int_of(raw, 26, 2) or 0
    if len(year) != 4 or len(mmdd) != 4 or not venue or race_no <= 0:
        return ""
    return f"{year}-{mmdd[:2]}-{mmdd[2:]}|{venue}|{race_no}"


def read_confirmed_payouts(open_from: str, race_from: str, to_date: str) -> tuple[dict[str, list[dict]], dict[str, list[dict]]]:
    """当日の HR と確定 SE を別セッションで読む。馬体重の JVOpen が閉じたあとで呼ぶ。"""
    try:
        import win32com.client
    except ImportError as error:
        raise RuntimeError("JV-Link から払戻を読むには pywin32 が必要です。") from error
    jv = win32com.client.Dispatch("JVDTLab.JVLink")
    init_code = jv.JVInit("UNKNOWN")
    if init_code != 0:
        raise RuntimeError(f"払戻の JVInit が失敗しました（コード {init_code}）。")
    found_tickets: dict[str, list[dict]] = {}
    bundle = Bundle()
    try:
        res = jv.JVOpen("RACE", f"{open_from}000000", 1, 0, 0, "")
        if isinstance(res, tuple):
            opened = res[0]
        else:
            opened = res
        if opened == -1:
            print("確定払戻の JVOpen(RACE) に該当データはありません。")
            return found_tickets, {}
        if opened != 0:
            raise RuntimeError(f"確定払戻の JVOpen(RACE) が失敗しました（コード {opened}）。")
        while True:
            r = jv.JVRead("", 110000, "")
            code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
            if code == 0:
                break
            if code == -1:
                jv.JVSkip()
                continue
            if code == -3:
                time.sleep(0.25)
                continue
            if code < 0:
                raise RuntimeError(f"確定払戻の JVRead が失敗しました（コード {code}）。")
            text = buff if isinstance(buff, str) else str(buff or "")
            kind = text[:2]
            if kind not in ("HR", "SE"):
                continue
            raw = jv_text_to_bytes(text, code)
            if len(raw) < 19:
                continue
            ymd = text_of(strip_newline(raw), 12, 8)
            if ymd.isdigit() and (ymd < race_from or (to_date and ymd > to_date)):
                continue
            if kind == "HR":
                race_id = hr_race_id(raw)
                tickets = read_hr_tickets(raw)
                if race_id and tickets:
                    found_tickets[race_id] = tickets
            elif kind == "SE":
                bundle.add_se(strip_newline(raw))
    finally:
        jv.JVClose()
    return found_tickets, confirmed_results_from_bundle(bundle)


def saved_payout(value: object) -> bool:
    if not isinstance(value, dict):
        return False
    tickets = value.get("tickets")
    results = value.get("results")
    return isinstance(tickets, list) and len(tickets) > 0 and isinstance(results, list) and len(results) > 0


def pending_payout_races(env: dict[str, str], start: str, end: str) -> set[str]:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。払戻は保存できません。")
    request = urllib.request.Request(
        f"{url}/rest/v1/upcoming_races?select=race_id,payouts&race_id=gte.{start}&race_id=lt.{end}&limit=2000",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    try:
        raw_body = urlopen_with_retry(request, timeout=60, label="pending_payout_races")
        payload = json.loads(raw_body.decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"払戻の保存済み確認に失敗しました（HTTP {error.code}）。{detail}") from error
    if not isinstance(payload, list):
        return set()
    races: set[str] = set()
    done: set[str] = set()
    for row in payload:
        if not isinstance(row, dict):
            continue
        race_id = str(row.get("race_id") or "")
        if not race_id:
            continue
        races.add(race_id)
        if saved_payout(row.get("payouts")):
            done.add(race_id)
    return races - done


def confirmed_results_from_bundle(bundle: Bundle) -> dict[str, list[dict]]:
    """確定済みの SE (bundle.runners) から、レースごとの確定着順・タイム・人気を組み立てる。"""
    grouped: dict[str, list[dict]] = defaultdict(list)
    for runner in bundle.runners.values():
        finish = int(runner.get("finish") or 0)
        if finish <= 0:
            continue
        race_key = runner.get("race_key")
        if not isinstance(race_key, tuple) or len(race_key) != 4:
            continue
        year, mmdd, venue_code, race_no = race_key
        venue = VENUES.get(str(venue_code), "")
        if len(str(year)) != 4 or len(str(mmdd)) != 4 or not venue or int(race_no or 0) <= 0:
            continue
        race_id = f"{year}-{str(mmdd)[:2]}-{str(mmdd)[2:]}|{venue}|{int(race_no)}"
        grouped[race_id].append(
            {
                "finish": finish,
                "number": int(runner.get("umaban") or 0),
                "gate": min(max(int(runner.get("gate") or 1), 1), 8),
                "name": str(runner.get("horse") or "").strip(),
                "timeSec": runner.get("finish_time_sec"),
                "popularity": int(runner.get("popularity") or 0) or None,
                "winOdds": float(runner.get("win_odds") or 0.0) or None,
            }
        )
    for race_id, items in grouped.items():
        items.sort(key=lambda item: (item["finish"], item["number"]))
    return dict(grouped)


def patch_payouts(
    env: dict[str, str],
    race_id: str,
    tickets: list[dict],
    results: list[dict] | None = None,
) -> None:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    quoted = urllib.parse.quote(race_id, safe="")
    body: dict[str, object] = {"tickets": tickets}
    if results:
        body["results"] = results
    request = urllib.request.Request(
        f"{url}/rest/v1/upcoming_races?race_id=eq.{quoted}",
        data=json.dumps({"payouts": body}, ensure_ascii=False).encode("utf-8"),
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        },
        method="PATCH",
    )
    try:
        urlopen_with_retry(request, timeout=45, label=f"payouts({race_id})")
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"{race_id} の払戻更新に失敗しました（HTTP {error.code}）。{detail}") from error


def save_confirmed_payouts(open_from: str, race_from: str, race_to: str, env: dict[str, str]) -> None:
    """払戻が未保存の当日レースだけ HR を読み、payouts 列だけを更新する。"""
    start = iso_from_ymd(race_from)
    end = iso_from_ymd(next_day(race_to))
    pending = pending_payout_races(env, start, end)
    if not pending:
        print("確定払戻の未保存レースはありません。")
        return
    found_tickets, found_results = read_confirmed_payouts(open_from, race_from, race_to)
    updated = 0
    for race_id in sorted(pending):
        tickets = found_tickets.get(race_id) or []
        results = found_results.get(race_id) or []
        if not tickets and not results:
            continue
        patch_payouts(env, race_id, tickets, results if results else None)
        updated += 1
    print(f"確定着順・払戻を {updated} レース保存しました。")


def service_key(env: dict[str, str]) -> str:
    return env.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("SUPABASE_SECRET_KEY") or ""


def upsert_payouts(rows: list[dict], env: dict[str, str]) -> None:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。公開キーでは登録できません。")
    endpoint = f"{url}/rest/v1/race_payouts?on_conflict=id"
    for start in range(0, len(rows), SUPABASE_UPSERT_CHUNK_SIZE):
        chunk = rows[start : start + SUPABASE_UPSERT_CHUNK_SIZE]
        request = urllib.request.Request(
            endpoint,
            data=json.dumps(chunk, ensure_ascii=False).encode("utf-8"),
            headers={
                "apikey": key,
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates,return=minimal",
            },
            method="POST",
        )
        try:
            urlopen_with_retry(request, timeout=45, label="race_payouts")
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="ignore")[:300]
            if error.code in {401, 403}:
                if "42501" in detail or "permission denied for table race_payouts" in detail:
                    raise RuntimeError(
                        "race_payouts テーブルの service_role 権限が不足しています（42501）。"
                        "Supabase SQL Editor で GRANT ALL ON TABLE public.race_payouts TO service_role; を実行してください。"
                    ) from error
                raise RuntimeError(
                    f"Supabase が秘密キーを拒否したか、書き込み権限がありません（HTTP {error.code}）。{detail}"
                ) from error
            raise RuntimeError(
                "race_payouts への登録に失敗しました。"
                "Supabase の SQL Editor で supabase/race_payouts.sql を実行してから、取り込みをやり直してください。"
                f"（HTTP {error.code}）{detail}"
            ) from error
        print(f"払戻登録 {start + len(chunk)} / {len(rows)}")


def upsert_rows(
    table: str,
    rows: list[dict],
    env: dict[str, str],
    label: str,
    *,
    timeout: int = 45,
    max_attempts: int = 5,
    base_delay: float = 2.0,
    chunk_size: int = SUPABASE_UPSERT_CHUNK_SIZE,
    quiet: bool = False,
) -> None:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。公開キーでは登録できません。")
    endpoint = f"{url}/rest/v1/{table}?on_conflict=id"
    start = 0
    step = max(1, chunk_size)
    while start < len(rows):
        chunk = rows[start : start + step]
        # PostgREST の一括 upsert はキーセットが同一である必要があるため揃える
        all_keys: set[str] = set()
        for item in chunk:
            all_keys.update(item.keys())
        normalized_chunk = [{k: item.get(k, None) for k in all_keys} for item in chunk]
        request = urllib.request.Request(
            endpoint,
            data=json.dumps(normalized_chunk, ensure_ascii=False).encode("utf-8"),
            headers={
                "apikey": key,
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates,return=minimal",
            },
            method="POST",
        )
        try:
            urlopen_with_retry(
                request,
                timeout=timeout,
                max_attempts=max_attempts,
                base_delay=base_delay,
                label=f"upsert({table})",
            )
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="ignore")[:300]
            if error.code in {401, 403}:
                raise RuntimeError(f"{table} への登録が拒否されました（HTTP {error.code}）。{detail}") from error
            missing = re.search(r"Could not find the '([^']+)' column", detail)
            if error.code == 400 and missing and any(missing.group(1) in row for row in chunk):
                column = missing.group(1)
                for row in rows:
                    row.pop(column, None)
                print(f"{table} に {column} 列が無いため、その項目を外して登録します。")
                continue
            raise RuntimeError(f"{table} への登録に失敗しました（HTTP {error.code}）。{detail}") from error
        if not quiet:
            print(f"{label} {start + len(chunk)} / {len(rows)}")
        start += step


def sync_upcoming_rows(upcoming: list[dict], env: dict[str, str]) -> list[dict]:
    """upcoming_races へ安全に反映する。
    - すでに枠順確定データ（horse_number > 0）がDBにあるレースは、木曜の枠順未確定データで上書きしない。
    - 枠順確定データ（または最新の枠順未確定データ）を登録する前に、同レースの古い仮行（horse_number = 0）を削除して二重化を防ぐ。
    """
    if not upcoming:
        return []
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        upsert_rows("upcoming_races", upcoming, env, "出馬表")
        return upcoming

    by_race: dict[str, list[dict]] = defaultdict(list)
    for row in upcoming:
        rid = str(row.get("race_id") or "")
        if rid:
            by_race[rid].append(row)

    incoming_confirmed: set[str] = set()
    incoming_pre_draw: set[str] = set()
    for rid, group in by_race.items():
        if any(int(item.get("horse_number") or 0) > 0 for item in group):
            incoming_confirmed.add(rid)
        else:
            incoming_pre_draw.add(rid)

    db_confirmed: set[str] = set()
    db_pre_draw: set[str] = set()
    all_rids = sorted(by_race.keys())
    for offset in range(0, len(all_rids), 25):
        chunk = all_rids[offset : offset + 25]
        quoted = ",".join(urllib.parse.quote(r, safe="|") for r in chunk)
        req = urllib.request.Request(
            f"{url}/rest/v1/upcoming_races?select=race_id,horse_number&race_id=in.({quoted})&limit=2000",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
        )
        try:
            raw_body = urlopen_with_retry(req, timeout=30, max_attempts=4, label="upcoming_races(draw-check)")
            existing = json.loads(raw_body.decode("utf-8"))
        except Exception:
            existing = []
        for item in existing if isinstance(existing, list) else []:
            rid = str(item.get("race_id") or "")
            if not rid:
                continue
            if int(item.get("horse_number") or 0) > 0:
                db_confirmed.add(rid)
            else:
                db_pre_draw.add(rid)

    # すでに枠順確定済みのレースは、未確定データで上書きしない
    protected_rids = incoming_pre_draw & db_confirmed
    if protected_rids:
        print(f"枠順確定済みの {len(protected_rids)} レースは枠順未確定データで上書きせず保護しました。")

    # 枠順確定へ移行するレース・木曜未確定を更新するレースの古い仮行（horse_number=0）を先に削除
    cleanup_rids = sorted((incoming_confirmed & db_pre_draw) | ((incoming_pre_draw - protected_rids) & db_pre_draw))
    for offset in range(0, len(cleanup_rids), 25):
        chunk = cleanup_rids[offset : offset + 25]
        quoted = ",".join(urllib.parse.quote(r, safe="|") for r in chunk)
        delete_query(f"race_id=in.({quoted})&horse_number=eq.0", env, table="upcoming_races")
    if cleanup_rids:
        print(f"枠順確定前の仮出馬表 {len(cleanup_rids)} レース分を最新データへ入れ替えました。")

    to_upsert = [row for row in upcoming if str(row.get("race_id") or "") not in protected_rids]
    if to_upsert:
        upsert_rows("upcoming_races", to_upsert, env, "出馬表")
    return to_upsert


def upsert(rows: list[dict], env: dict[str, str]) -> None:
    upsert_rows("race_entries", rows, env, "登録")


def delete_query(query: str, env: dict[str, str], table: str = "race_entries") -> None:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。古い出走を削除できません。")
    request = urllib.request.Request(
        f"{url}/rest/v1/{table}?{query}",
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Prefer": "return=minimal",
        },
        method="DELETE",
    )
    try:
        urlopen_with_retry(request, timeout=60, label=f"delete({table})")
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"古い出走の削除に失敗しました（HTTP {error.code}）。{detail}") from error


def fetch_ids(query: str, env: dict[str, str]) -> list[str]:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。公開キーでは削除できません。")
    request = urllib.request.Request(
        f"{url}/rest/v1/race_entries?select=id&{query}",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    try:
        raw_body = urlopen_with_retry(request, timeout=60, label="fetch_ids(race_entries)")
        payload = json.loads(raw_body.decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"初期デモの確認に失敗しました（HTTP {error.code}）。{detail}") from error
    if not isinstance(payload, list):
        raise RuntimeError("初期デモの確認結果が想定と違います。削除はしていません。")
    return [str(row.get("id", "")) for row in payload]


def delete_initial_demo(env: dict[str, str]) -> None:
    allowed = set(DEMO_IDS)
    listed = ",".join(DEMO_IDS)
    found = fetch_ids(f"id=in.({listed})", env)
    unexpected = sorted(item for item in found if item not in allowed)
    if unexpected:
        raise RuntimeError(
            "R001〜R150 以外の id が削除対象に含まれたため中止しました: " + ", ".join(unexpected[:10])
        )
    if len(found) != len(set(found)):
        raise RuntimeError("同じ id が重複して返ったため中止しました。削除はしていません。")
    if not found:
        print("初期デモ R001〜R150 は見つかりませんでした。削除はしていません。")
        return
    print(f"初期デモ {len(found)} 走を削除します。対象は R001〜R150 のうち存在するものだけです。")
    delete_query(f"id=in.({listed})", env)
    left = fetch_ids(f"id=in.({listed})", env)
    if left:
        raise RuntimeError(f"削除後も {len(left)} 走残っています。本番データは削除していません。")
    print(f"初期デモ {len(found)} 走を削除しました。本番の id には触れていません。")


def roi_log_cutoff(today: date | None = None) -> str:
    """実行日から5年前。2026-12-01 より前にはしない。"""
    anchor = today or date.today()
    try:
        aged = anchor.replace(year=anchor.year - 5)
    except ValueError:
        aged = date(anchor.year - 5, anchor.month, 28)
    aged_iso = aged.isoformat()
    return aged_iso if aged_iso > LOG_START else LOG_START


def is_timeout_error_message(message: str) -> bool:
    lowered = message.lower()
    return "57014" in message or "statement timeout" in lowered or "timed out" in lowered


def fetch_table_ids(table: str, query: str, env: dict[str, str]) -> list[str]:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。古い出走を削除できません。")
    request = urllib.request.Request(
        f"{url}/rest/v1/{table}?select=id&{query}",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    try:
        raw_body = urlopen_with_retry(request, timeout=60, label=f"fetch_table_ids({table})")
        payload = json.loads(raw_body.decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"古い出走の確認に失敗しました（HTTP {error.code}）。{detail}") from error
    if not isinstance(payload, list):
        return []
    return [str(row.get("id", "")) for row in payload if row.get("id")]


def fetch_min_date(table: str, date_col: str, env: dict[str, str]) -> str | None:
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。古い出走を削除できません。")
    request = urllib.request.Request(
        f"{url}/rest/v1/{table}?select={date_col}&order={date_col}.asc&limit=1",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    try:
        raw_body = urlopen_with_retry(request, timeout=60, label=f"fetch_min_date({table})")
        payload = json.loads(raw_body.decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"古い出走の日付確認に失敗しました（HTTP {error.code}）。{detail}") from error
    if not isinstance(payload, list) or not payload:
        return None
    raw = str(payload[0].get(date_col) or "").strip()
    return raw[:10] if len(raw) >= 10 else None


def encode_postgrest_in_values(values: list[str]) -> str:
    encoded: list[str] = []
    for item in values:
        escaped = item.replace("\\", "\\\\").replace('"', '\\"')
        encoded.append(urllib.parse.quote(f'"{escaped}"', safe=""))
    return ",".join(encoded)


def delete_ids_in_batches(table: str, ids: list[str], env: dict[str, str], chunk_size: int = 150) -> int:
    deleted = 0
    index = 0
    current_size = max(1, chunk_size)
    while index < len(ids):
        chunk = ids[index : index + current_size]
        listed = encode_postgrest_in_values(chunk)
        try:
            delete_query(f"id=in.({listed})", env, table)
            deleted += len(chunk)
            index += len(chunk)
        except RuntimeError as error:
            if is_timeout_error_message(str(error)) and current_size > 25:
                current_size = max(25, current_size // 2)
                time.sleep(0.5)
                continue
            raise
    return deleted


def delete_by_date_windows(
    table: str,
    date_col: str,
    cutoff_iso: str,
    extra_query: str,
    env: dict[str, str],
    window_days: int = 90,
    batch_size: int = 200,
) -> int:
    min_iso = fetch_min_date(table, date_col, env)
    if not min_iso or min_iso >= cutoff_iso:
        return 0
    cursor = date.fromisoformat(min_iso)
    cutoff_date = date.fromisoformat(cutoff_iso)
    total_deleted = 0
    current_days = max(1, window_days)

    while cursor < cutoff_date:
        window_end = min(cursor + timedelta(days=current_days), cutoff_date)
        query = f"{date_col}=gte.{cursor.isoformat()}&{date_col}=lt.{window_end.isoformat()}"
        if extra_query:
            query = f"{query}&{extra_query}"
        try:
            ids = fetch_table_ids(table, f"{query}&limit={batch_size}", env)
        except RuntimeError as error:
            if is_timeout_error_message(str(error)) and current_days > 1:
                current_days = max(1, current_days // 2)
                time.sleep(0.5)
                continue
            raise
        if not ids:
            cursor = window_end
            if current_days < window_days:
                current_days = min(window_days, current_days * 2)
            continue
        total_deleted += delete_ids_in_batches(table, ids, env, chunk_size=150)
        if len(ids) < batch_size:
            cursor = window_end
    return total_deleted


def delete_old_roi_logs(env: dict[str, str], today: date | None = None) -> None:
    cutoff = roi_log_cutoff(today)
    try:
        removed = delete_by_date_windows("ai_mark_logs", "race_date", cutoff, "", env)
    except RuntimeError as error:
        message = str(error)
        if "ai_mark_logs" in message or "PGRST205" in message or "42P01" in message:
            print("ai_mark_logs がまだないため、回収率実績の削除は飛ばしました。")
            return
        raise
    print(f"注目馬10選・AI推奨印の回収率実績は {cutoff} より前を {removed} 件削除しました。直近5年は残しています。")


def delete_outside(flat_iso: str, stakes_iso: str, env: dict[str, str]) -> None:
    if flat_iso > LOG_START or stakes_iso > LOG_START:
        print(f"保持境界が {LOG_START} 以降です。推奨印ログの開始日より新しい成績は、境界より古いものだけ消します。")
    jra_in = ",".join(urllib.parse.quote(v) for v in VENUES.values())
    non_jra_cutoff = (date.today() + timedelta(days=365)).isoformat()
    non_jra_removed = delete_by_date_windows("race_entries", "date", non_jra_cutoff, f"venue=not.in.({jra_in})", env)
    if non_jra_removed:
        print(f"JRA中央10場以外の不要な出走を {non_jra_removed} 走削除しました。")
    stakes = urllib.parse.quote(STAKES_CLASS)
    flat_removed = delete_by_date_windows("race_entries", "date", flat_iso, f"race_class=neq.{stakes}", env)
    print(f"平場・特別は {flat_iso} より前を {flat_removed} 走削除しました。")
    stakes_removed = delete_by_date_windows("race_entries", "date", stakes_iso, f"race_class=eq.{stakes}", env)
    print(f"重賞は {stakes_iso} より前を {stakes_removed} 走削除しました。")
    try:
        payouts_removed = delete_by_date_windows("race_payouts", "date", stakes_iso, "", env)
        print(f"払戻は {stakes_iso} より前を {payouts_removed} 件削除しました。")
    except RuntimeError as error:
        message = str(error)
        if "race_payouts" not in message and "PGRST205" not in message and "42P01" not in message:
            raise
        print("race_payouts がまだないため、古い払戻の削除は飛ばしました。")


def dump_csv(rows: list[dict], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=COLUMNS, lineterminator="\r\n")
        writer.writeheader()
        writer.writerows(rows)


def print_summary(rows: list[dict]) -> None:
    print(f"{len(rows)} 走を組み立てました。")
    for row in rows[:12]:
        print(
            f"{row['id']} {row['date']} {row['venue']}{row['surface']}{row['distance']} "
            f"{row['horse']} {row['finish']}着 父:{row['sire']} {row['interval']} "
            f"単勝{row['win_payout']}円 複勝{row['place_payout']}円"
        )
    if len(rows) > 12:
        print(f"... ほか {len(rows) - 12} 走")


def fetch_saved_card(env: dict[str, str], start: str, end: str) -> list[dict]:
    """登録済みの出馬表を、父名・指数の付け直しに使う。"""
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        return []
    rows: list[dict] = []
    offset = 0
    while offset < 4000:
        request = urllib.request.Request(
            f"{url}/rest/v1/upcoming_races?select=*&race_id=gte.{start}&race_id=lt.{end}&order=id.asc&limit=1000&offset={offset}",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
        )
        try:
            raw_body = urlopen_with_retry(request, timeout=45, label="upcoming_races(day)")
            payload = json.loads(raw_body.decode("utf-8"))
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="ignore")[:200]
            print(f"登録済み出馬表を読めませんでした（HTTP {error.code}）。{detail}")
            return []
        if not isinstance(payload, list) or not payload:
            break
        rows.extend(item for item in payload if isinstance(item, dict))
        if len(payload) < 1000:
            break
        offset += 1000
    keys: set[str] = set()
    for row in rows:
        keys.update(row)
    for row in rows:
        for column in keys:
            row.setdefault(column, None)
    return rows


def _normalize_horse_name_key(name: str) -> str:
    return re.sub(r"[\s\u3000]+", "", str(name or "")).strip()


def _infer_jra_gate(horse_number: int, field_size: int) -> int:
    if horse_number <= 0:
        return 0
    if field_size <= 8:
        return min(8, horse_number)
    extra = field_size - 8
    single_gates = max(0, 8 - extra)
    if horse_number <= single_gates:
        return horse_number
    rem = horse_number - single_gates
    if field_size <= 16:
        return min(8, single_gates + (rem + 1) // 2)
    triple_gates = field_size - 16
    double_gates = 8 - triple_gates
    if horse_number <= double_gates * 2:
        return (horse_number + 1) // 2
    return min(8, double_gates + (horse_number - double_gates * 2 + 2) // 3)


def _local_race_ids_for_range(start: str, end: str) -> list[str]:
    """ローカルの事前保存ファイル・AI予測ファイルから対象期間の race_id 一覧を軽量取得する。"""
    found: set[str] = set()
    if FAST_SNAPSHOT_PATH.exists():
        try:
            snap = json.loads(FAST_SNAPSHOT_PATH.read_text(encoding="utf-8"))
            races = snap.get("races") if isinstance(snap, dict) else None
            if isinstance(races, dict):
                for rid in races.keys():
                    rdate = str(rid).split("|", 1)[0]
                    if start <= rdate < end:
                        found.add(str(rid))
        except Exception:
            pass
    if not found and LATEST_AI_PREDICTIONS_PATH.exists():
        try:
            ai = json.loads(LATEST_AI_PREDICTIONS_PATH.read_text(encoding="utf-8"))
            horses = ai.get("horses") if isinstance(ai, dict) else None
            if isinstance(horses, list):
                for h in horses:
                    if not isinstance(h, dict):
                        continue
                    rid = str(h.get("race_id") or "")
                    rdate = rid.split("|", 1)[0]
                    if rid and start <= rdate < end:
                        found.add(rid)
        except Exception:
            pass
    return sorted(found)


def _race_ids_from_bundle(bundle: Bundle, start: str, end: str) -> list[str]:
    """速報 Bundle 内のキーから対象期間の race_id 一覧を抽出する。"""
    found: set[str] = set()
    for collection in (bundle.weights, bundle.odds, bundle.jockeys):
        for horse_id in collection.keys():
            rid = str(horse_id).rsplit("-", 1)[0]
            rdate = rid.split("|", 1)[0]
            if "|" in rid and start <= rdate < end:
                found.add(rid)
    for horse_id in bundle.scratches:
        rid = str(horse_id).rsplit("-", 1)[0]
        rdate = rid.split("|", 1)[0]
        if "|" in rid and start <= rdate < end:
            found.add(rid)
    return sorted(found)


def _dates_in_range(start: str, end: str) -> list[str]:
    out: list[str] = []
    try:
        cur = datetime.strptime(start, "%Y-%m-%d").date()
        lim = datetime.strptime(end, "%Y-%m-%d").date()
    except ValueError:
        return out
    while cur < lim and len(out) < 14:
        out.append(cur.strftime("%Y-%m-%d"))
        cur += timedelta(days=1)
    return out


def fetch_upcoming_race_ids_by_venue(env: dict[str, str], start: str, end: str) -> list[str]:
    """開催日・開催場単位の軽量クエリで race_id 一覧を取得する。"""
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        return []
    found: set[str] = set()
    for iso_day in _dates_in_range(start, end):
        for venue in VENUES.values():
            prefix = urllib.parse.quote(f"{iso_day}|{venue}|", safe="|")
            request = urllib.request.Request(
                f"{url}/rest/v1/upcoming_races?select=race_id&race_id=like.{prefix}*&limit=300",
                headers={"apikey": key, "Authorization": f"Bearer {key}"},
            )
            try:
                raw_body = urlopen_with_retry(
                    request,
                    timeout=15,
                    max_attempts=2,
                    base_delay=1.5,
                    label=f"upcoming_races(ids:{iso_day}|{venue})",
                )
                payload = json.loads(raw_body.decode("utf-8"))
            except Exception:
                continue
            if isinstance(payload, list):
                for item in payload:
                    if isinstance(item, dict) and item.get("race_id"):
                        found.add(str(item["race_id"]))
    return sorted(found)


def fetch_upcoming_race(env: dict[str, str], race_id: str, *, timeout: int = 20, max_attempts: int = 5) -> list[dict]:
    """1レース単位（race_id=eq）で upcoming_races を軽量取得する。"""
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。公開キーでは更新できません。")
    encoded = urllib.parse.quote(race_id, safe="|")
    request = urllib.request.Request(
        f"{url}/rest/v1/upcoming_races?select=*&race_id=eq.{encoded}&limit=40",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    raw_body = urlopen_with_retry(
        request,
        timeout=timeout,
        max_attempts=max_attempts,
        base_delay=1.5,
        label=f"upcoming_races({race_id})",
    )
    payload = json.loads(raw_body.decode("utf-8"))
    if not isinstance(payload, list):
        return []
    return [item for item in payload if isinstance(item, dict)]


def fetch_upcoming_day(env: dict[str, str], start: str, end: str, race_ids: list[str] | None = None) -> list[dict]:
    """対象日の出馬表をレース単位の小分けクエリで取得する（statement timeout 回避）。"""
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。公開キーでは更新できません。")
    target_ids = sorted(set(race_ids)) if race_ids else _local_race_ids_for_range(start, end)
    if not target_ids:
        target_ids = fetch_upcoming_race_ids_by_venue(env, start, end)
    if not target_ids:
        return []
    rows: list[dict] = []
    failed = 0
    for rid in target_ids:
        try:
            race_rows = fetch_upcoming_race(env, rid, timeout=20, max_attempts=5)
            rows.extend(race_rows)
        except Exception as error:
            failed += 1
            print(f"出馬表の小分け取得をスキップしました（{rid}: {error}）。")
    if failed > 0:
        print(f"出馬表の小分け取得結果: 成功 {len(target_ids) - failed} / {len(target_ids)} レース（スキップ {failed}）。")
    return rows


def sync_fast_race_snapshot(bundle: Bundle, start: str, end: str) -> int:
    """JRA-VANから取得した最新馬体重・オッズ・馬場・取消等をローカル事前保存ファイルへ反映する。"""
    if not FAST_SNAPSHOT_PATH.exists():
        return 0
    try:
        snapshot = json.loads(FAST_SNAPSHOT_PATH.read_text(encoding="utf-8"))
    except Exception as error:
        print(f"事前保存ファイルの読み込みに失敗しました（{error}）。")
        return 0
    races = snapshot.get("races") if isinstance(snapshot, dict) else None
    if not isinstance(races, dict):
        return 0

    # 枠順未確定の事前保存データを補完するため、同梱AI予測から確定馬番・オッズを読み込む
    ai_by_race_name: dict[tuple[str, str], dict] = {}
    if LATEST_AI_PREDICTIONS_PATH.exists():
        try:
            ai_data = json.loads(LATEST_AI_PREDICTIONS_PATH.read_text(encoding="utf-8"))
            for item in ai_data.get("horses") or []:
                if not isinstance(item, dict):
                    continue
                rid = str(item.get("race_id") or "")
                nkey = _normalize_horse_name_key(str(item.get("horse") or ""))
                if rid and nkey:
                    ai_by_race_name[(rid, nkey)] = item
        except Exception:
            pass

    confirmed_results = confirmed_results_from_bundle(bundle)
    updated_horses = 0
    updated_races = 0

    for race_id, race in races.items():
        if not isinstance(race, dict):
            continue
        rdate = str(race_id).split("|", 1)[0]
        if not (start <= rdate < end):
            continue
        horses = race.get("horses")
        if not isinstance(horses, list) or not horses:
            continue

        race_changed = False
        venue = str(race.get("venue") or "")
        surface = str(race.get("surface") or "")
        field_size = len(horses)

        cushion = bundle.cushions.get(venue)
        if cushion is not None and surface == "芝" and race.get("cushionValue") != cushion:
            race["cushionValue"] = cushion
            race_changed = True
        moist = bundle.moistures.get(venue)
        if moist:
            val = moist.get("dirt") if surface == "ダート" else moist.get("turf")
            if val is not None and race.get("moisture") != val:
                race["moisture"] = val
                race_changed = True
        going = bundle.goings.get((rdate, venue))
        if going:
            if going.get("going_turf") and race.get("goingTurf") != going["going_turf"]:
                race["goingTurf"] = going["going_turf"]
                race_changed = True
            if going.get("going_dirt") and race.get("goingDirt") != going["going_dirt"]:
                race["goingDirt"] = going["going_dirt"]
                race_changed = True
            live_going = going.get("going_dirt") if surface == "ダート" else going.get("going_turf")
            if live_going and race.get("trackCondition") != live_going:
                race["trackCondition"] = live_going
                race_changed = True
            if going.get("weather") and race.get("weather") != going["weather"]:
                race["weather"] = going["weather"]
                race_changed = True

        tickets = bundle.confirmed_tickets.get(race_id)
        if tickets:
            race["payouts"] = tickets
            race_changed = True
        results = confirmed_results.get(race_id)
        if results:
            race["results"] = results
            race_changed = True

        for horse in horses:
            if not isinstance(horse, dict):
                continue
            horse_changed = False
            number = int(horse.get("number") or 0)
            name_key = _normalize_horse_name_key(str(horse.get("name") or ""))
            ai_match = ai_by_race_name.get((race_id, name_key))
            if number <= 0 and ai_match:
                ai_num = int(ai_match.get("horse_number") or 0)
                if ai_num > 0:
                    number = ai_num
                    horse["number"] = number
                    horse_changed = True
            if number > 0 and int(horse.get("gate") or 0) <= 0:
                horse["gate"] = _infer_jra_gate(number, field_size)
                horse_changed = True
            if number <= 0:
                if horse_changed:
                    race_changed = True
                continue

            horse_id = f"{race_id}-{number}"
            weight = bundle.weights.get(horse_id)
            if weight:
                if horse.get("bodyWeight") != weight["body_weight"] or horse.get("bodyWeightDiff") != weight["body_weight_diff"]:
                    horse["bodyWeight"] = weight["body_weight"]
                    horse["bodyWeightDiff"] = weight["body_weight_diff"]
                    horse_changed = True

            if bundle.saw_meeting:
                scratched = horse_id in bundle.scratches
                if bool(horse.get("scratched")) != scratched:
                    horse["scratched"] = scratched
                    horse_changed = True
            elif horse_id in bundle.scratches and not horse.get("scratched"):
                horse["scratched"] = True
                horse_changed = True

            change = bundle.jockeys.get(horse_id)
            if change:
                if change.get("jockey") and horse.get("jockey") != change["jockey"]:
                    horse["jockey"] = change["jockey"]
                    horse["rideStreak"] = "テン乗り"
                    horse_changed = True
                if change.get("impost") is not None and horse.get("impost") != change["impost"]:
                    horse["impost"] = change["impost"]
                    horse_changed = True

            odds_info = bundle.odds.get(horse_id)
            if odds_info:
                if odds_info["win_odds"] > 0 and horse.get("winOdds") != odds_info["win_odds"]:
                    horse["winOdds"] = odds_info["win_odds"]
                    horse_changed = True
                if odds_info["popularity"] > 0 and horse.get("popularity") != odds_info["popularity"]:
                    horse["popularity"] = odds_info["popularity"]
                    horse_changed = True
            elif float(horse.get("winOdds") or 0) <= 0 and ai_match and float(ai_match.get("win_odds") or 0) > 0:
                horse["winOdds"] = float(ai_match["win_odds"])
                horse_changed = True

            if horse_changed:
                updated_horses += 1
                race_changed = True

        # 馬番が揃っていれば馬番順へ並べ替えて preDraw を解除する
        if all(int(h.get("number") or 0) > 0 for h in horses if isinstance(h, dict)):
            horses.sort(key=lambda h: (int(h.get("number") or 0), str(h.get("name") or "")))
            if race.get("preDraw"):
                race["preDraw"] = False
                race_changed = True

        if race_changed:
            updated_races += 1

    if updated_races > 0 or updated_horses > 0:
        snapshot["generatedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        FAST_SNAPSHOT_PATH.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(
            f"事前保存ファイル（fast-race-cards-snapshot.json）を更新しました。"
            f"対象レース {updated_races}、更新馬 {updated_horses} 頭（馬体重取得 {len(bundle.weights)} 頭）。"
        )
    return updated_horses


def _apply_live_fields_to_rows(horses: list[dict], bundle: Bundle) -> list[dict]:
    """取得済みの upcoming_races 行へ速報フィールドを適用し、変更行を返す。"""
    ready: list[dict] = []
    for horse in horses:
        horse_id = str(horse.get("id") or "")
        if not horse_id:
            continue
        # 既存行の全カラムをベースにして更新（NOT NULL制約・キー一致を満たす）
        row = dict(horse)
        # テーブルに存在しない古い一時キーを除去
        for drop_k in ("going_turf", "going_dirt", "moisture"):
            row.pop(drop_k, None)

        changed = False
        weight = bundle.weights.get(horse_id)
        if weight:
            row["body_weight"] = weight["body_weight"]
            row["body_weight_diff"] = weight["body_weight_diff"]
            changed = True
        if bundle.saw_meeting:
            row["is_scratched"] = horse_id in bundle.scratches
            changed = True
        elif horse_id in bundle.scratches:
            row["is_scratched"] = True
            changed = True
        change = bundle.jockeys.get(horse_id)
        if change:
            if change["jockey"]:
                row["jockey"] = change["jockey"]
                row["ride_streak"] = "テン乗り"
            if change["jockey_code"]:
                row["jockey_code"] = change["jockey_code"]
            if change["impost"] is not None:
                row["impost"] = change["impost"]
            changed = True
        race_id = str(horse.get("race_id") or "")
        date_str = race_id.split("|", 1)[0]
        venue = str(horse.get("venue") or "")
        surface = str(horse.get("surface") or "")
        cushion = bundle.cushions.get(venue)
        if cushion is not None and surface == "芝":
            row["cushion_value"] = cushion
            changed = True
        moist = bundle.moistures.get(venue)
        if moist:
            val = moist.get("dirt") if surface == "ダート" else moist.get("turf")
            if val is not None:
                row["moisture_content"] = val
                changed = True
        going = bundle.goings.get((date_str, venue))
        if going:
            live = going.get("going_dirt") if surface == "ダート" else going.get("going_turf")
            if live:
                row["track_condition"] = live
                changed = True
            live_weather = going.get("weather")
            if live_weather:
                current_label = str(row.get("race_label") or "")
                parts = [p.strip() for p in current_label.split("||")]
                if len(parts) >= 4 and parts[3] != live_weather:
                    parts[3] = live_weather
                    row["race_label"] = " || ".join(parts).rstrip()
                    changed = True
        odds_info = bundle.odds.get(horse_id)
        if odds_info:
            if odds_info["win_odds"] > 0:
                row["win_odds"] = odds_info["win_odds"]
                changed = True
            if odds_info["popularity"] > 0:
                row["popularity"] = odds_info["popularity"]
                changed = True
        if changed:
            ready.append(row)
    return ready


def apply_live_board(bundle: Bundle, env: dict[str, str], start: str, end: str) -> list[str]:
    """出馬表だけ速報を反映する。成績テーブルは更新しない。DB高負荷時はレース単位で小分け更新し、事前保存ファイルにも必ず反映する。"""
    global _LAST_LIVE_DB_ABORTED
    _LAST_LIVE_DB_ABORTED = False
    # 1. DB の応答状況にかかわらず、まずローカルの事前保存ファイルへ最新速報を反映する
    snapshot_updated = sync_fast_race_snapshot(bundle, start, end)

    # 2. 対象レース一覧を集約し、レース単位で小分け読み取り・小分け更新する
    target_ids = sorted(set(_race_ids_from_bundle(bundle, start, end)) | set(_local_race_ids_for_range(start, end)))
    if not target_ids:
        target_ids = fetch_upcoming_race_ids_by_venue(env, start, end)
    if not target_ids:
        print("対象日の出馬表がありません。速報は出馬表の取り込み後に付きます。")
        return []

    saved_races = 0
    saved_horses = 0
    failed_races = 0
    consecutive_failures = 0
    aborted_by_db_load = False
    saved_dates: set[str] = set()

    for idx, race_id in enumerate(target_ids):
        try:
            horses = fetch_upcoming_race(env, race_id, timeout=12, max_attempts=2)
        except Exception as error:
            failed_races += 1
            consecutive_failures += 1
            print(f"DB小分け取得スキップ（{race_id}: {error}）。")
            if consecutive_failures >= 3 and saved_races == 0:
                remaining = len(target_ids) - (idx + 1)
                if remaining > 0:
                    failed_races += remaining
                    aborted_by_db_load = True
                    print(f"DB無応答が連続したため、残り {remaining} レースのDB直接更新を中断します（事前保存ファイルは更新済み）。")
                break
            continue
        if not horses:
            continue
        ready = _apply_live_fields_to_rows(horses, bundle)
        if not ready:
            consecutive_failures = 0
            continue
        try:
            upsert_rows(
                "upcoming_races",
                ready,
                env,
                f"速報({race_id})",
                timeout=15,
                max_attempts=2,
                base_delay=1.5,
                chunk_size=24,
                quiet=True,
            )
            saved_races += 1
            saved_horses += len(ready)
            consecutive_failures = 0
            saved_dates.add(race_id.split("|", 1)[0])
        except RuntimeError as error:
            if "PGRST204" in str(error) or "42703" in str(error):
                raise RuntimeError(
                    "upcoming_races に速報用の列がありません。"
                    "Supabase の SQL Editor で supabase/upcoming_races.sql を実行してから、もう一度取り込んでください。"
                ) from error
            failed_races += 1
            consecutive_failures += 1
            print(f"DB小分け更新スキップ（{race_id}: {error}）。")
            if consecutive_failures >= 3 and saved_races == 0:
                remaining = len(target_ids) - (idx + 1)
                if remaining > 0:
                    failed_races += remaining
                    aborted_by_db_load = True
                    print(f"DB更新失敗が連続したため、残り {remaining} レースのDB直接更新を中断します（事前保存ファイルは更新済み）。")
                break
        except Exception as error:
            failed_races += 1
            consecutive_failures += 1
            print(f"DB小分け更新スキップ（{race_id}: {error}）。")
            if consecutive_failures >= 3 and saved_races == 0:
                remaining = len(target_ids) - (idx + 1)
                if remaining > 0:
                    failed_races += remaining
                    aborted_by_db_load = True
                    print(f"DB更新失敗が連続したため、残り {remaining} レースのDB直接更新を中断します（事前保存ファイルは更新済み）。")
                break

    if saved_horses > 0:
        print(
            f"速報をDBへ反映しました（成功 {saved_races} / {len(target_ids)} レース、{saved_horses} 頭、スキップ {failed_races}）。"
            f"馬体重 {len(bundle.weights)}、単勝オッズ {len(bundle.odds)}、取消 {len(bundle.scratches)}、騎手変更 {len(bundle.jockeys)}、馬場 {len(bundle.goings)}、クッション値 {len(bundle.cushions)}。"
        )
    elif failed_races > 0 or aborted_by_db_load:
        if aborted_by_db_load:
            _LAST_LIVE_DB_ABORTED = True
        print(
            f"DB高負荷のため upcoming_races への直接更新を {failed_races} / {len(target_ids)} レース見送りました。"
            f"ローカル事前保存ファイルへの反映（更新馬 {snapshot_updated} 頭）は完了しています。"
        )
    else:
        print("反映する速報はありませんでした。race_entries は変更していません。")

    if not saved_dates and snapshot_updated > 0:
        saved_dates.update(_dates_in_range(start, end))
    return sorted(saved_dates)


def save_live_results(bundle: Bundle, env: dict[str, str]) -> None:
    """速報0B12から取得した確定払戻金・確定着順をSupabaseに保存する。"""
    # 1. race_payouts テーブル（馬連・馬単・3連複・3連単などの確定払戻）
    payout_rows = payout_rows_from_bundle(bundle)
    if payout_rows:
        try:
            upsert_payouts(payout_rows, env)
            print(f"確定払戻を {len(payout_rows)} レース分 race_payouts に登録しました。")
        except Exception as error:
            print(f"race_payouts への確定払戻登録はスキップしました（{error}）。")

    # 2. upcoming_races の payouts 列（出走表画面の確定配当・確定着順）
    confirmed_results = confirmed_results_from_bundle(bundle)
    target_race_ids = sorted(set(bundle.confirmed_tickets.keys()) | set(confirmed_results.keys()))
    if target_race_ids:
        updated_tickets = 0
        for race_id in target_race_ids:
            tickets = bundle.confirmed_tickets.get(race_id) or []
            results = confirmed_results.get(race_id) or []
            if not tickets and not results:
                continue
            try:
                patch_payouts(env, race_id, tickets, results if results else None)
                updated_tickets += 1
            except Exception:
                pass
        if updated_tickets > 0:
            print(f"出走表の確定着順・払戻を {updated_tickets} レース分 upcoming_races に反映しました。")

    # 3. race_entries テーブル（確定着順・走破タイムなどを回収率集計用に保存）
    if bundle.runners:
        try:
            entries = rows_from_bundle(bundle)
            finished_entries = [e for e in entries if isinstance(e.get("finish"), int) and e["finish"] > 0]
            if finished_entries:
                upsert_rows("race_entries", finished_entries, env, "確定着順")
                print(f"確定着順を {len(finished_entries)} 頭分 race_entries に登録しました。")
        except Exception as error:
            print(f"race_entries への確定着順登録はスキップしました（{error}）。")


def _short_window(start: str, end: str) -> bool:
    if len(start) != 8 or len(end) != 8 or not start.isdigit() or not end.isdigit():
        return False
    from datetime import datetime

    span = (datetime.strptime(end, "%Y%m%d") - datetime.strptime(start, "%Y%m%d")).days
    return 0 <= span <= 14


def _shift_day(day: str, delta: int) -> str:
    from datetime import date, timedelta

    return (date.fromisoformat(day) + timedelta(days=delta)).isoformat()


def _same_jockeys(jockey: str, starts: list[dict]) -> int:
    current = jockey_name_key(jockey)
    if not current:
        return 0
    same = 0
    for item in starts:
        past = jockey_name_key(str(item.get("jockey") or ""))
        if not past or past != current:
            break
        same += 1
    return same


def _form_page(url: str, key: str, path: str) -> list[dict] | None:
    request = urllib.request.Request(
        f"{url}/rest/v1/{path}",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    try:
        raw_body = urlopen_with_retry(request, timeout=25, max_attempts=4, label="form_page")
        payload = json.loads(raw_body.decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="ignore")[:180]
        print(f"前走の取得を飛ばしました（HTTP {error.code}）。{detail}")
        return None
    except urllib.error.URLError as error:
        print(f"前走の取得に接続できませんでした（{error.reason}）。")
        return None
    return payload if isinstance(payload, list) else []


def fill_sires_by_name(rows: list[dict]) -> None:
    """DIFF に父が無い馬は、DIFN の競走馬マスタを馬名で引く。"""
    needed = {str(row.get("horse") or "") for row in rows if str(row.get("sire") or "") in {"", "不明"}}
    needed.discard("")
    if not needed:
        return
    try:
        import win32com.client
    except ImportError:
        print("種牡馬の補完は pywin32 が無いため飛ばしました。")
        return
    jv = win32com.client.Dispatch("JVDTLab.JVLink")
    if jv.JVInit("UNKNOWN") != 0:
        print("種牡馬の補完は JVInit に失敗したため飛ばしました。")
        return
    res = jv.JVOpen("DIFN", "20200101000000", 1, 0, 0, "")
    opened = res[0] if isinstance(res, tuple) else res
    if opened != 0:
        jv.JVClose()
        print(f"種牡馬マスタをスキップしました（コード {opened}）。")
        return
    found: dict[str, str] = {}
    scanned = 0
    while needed and scanned < 250000:
        read = jv.JVRead("", 110000, "")
        code, buff = (read[0], read[1]) if isinstance(read, tuple) else (read, "")
        if code == 0:
            break
        if code == -1:
            jv.JVSkip()
            continue
        if code == -3:
            time.sleep(0.25)
            continue
        if code < 0:
            break
        scanned += 1
        raw = strip_newline(jv_text_to_bytes(buff if isinstance(buff, str) else str(buff or ""), code))
        if raw[:2] != b"UM":
            continue
        name = text_of(raw, 47, 36)
        if name not in needed:
            continue
        legacy = len(raw) < 1600
        sire = text_of(raw, 205 + (8 if legacy else 10), 36)
        if sire and sire != "不明":
            found[name] = sire
            needed.discard(name)
    jv.JVClose()
    for row in rows:
        sire = found.get(str(row.get("horse") or ""))
        if sire:
            row["sire"] = sire
    print(f"種牡馬マスタから父名を {len(found)} 頭補いました。未確定は {len(needed)} 頭です。")


def refresh_card_results(names: set[str], env: dict[str, str], race_from: str) -> None:
    """出走馬の過去16か月だけ、走破タイムを正しい位置で読み直して指数を付け直す。"""
    wanted = {name.strip() for name in names if name.strip() and name.strip() != "不明"}
    if not wanted or len(race_from) != 8:
        return
    try:
        import win32com.client
    except ImportError:
        print("過去走タイムの直しは pywin32 が無いため飛ばしました。")
        return
    from datetime import datetime, timedelta

    end = datetime.strptime(race_from, "%Y%m%d")
    start_ymd = (end - timedelta(days=480)).strftime("%Y%m%d")
    end_ymd = (end - timedelta(days=1)).strftime("%Y%m%d")
    jv = win32com.client.Dispatch("JVDTLab.JVLink")
    if jv.JVInit("UNKNOWN") != 0:
        print("過去走タイムの直しは JVInit に失敗したため飛ばしました。")
        return
    bundle = Bundle()
    # DIFN の SE は競馬場コードの並びが RACE と違うので成績には使わない。
    res = jv.JVOpen("RACE", f"{start_ymd}000000", 1, 0, 0, "")
    opened = res[0] if isinstance(res, tuple) else res
    announced = res[1] if isinstance(res, tuple) and len(res) > 1 else 0
    if opened != 0:
        jv.JVClose()
        print(f"過去走の JVOpen をスキップしました（コード {opened}）。")
        return
    print(f"出走馬の過去走を {start_ymd} から {end_ymd} まで読み直します。")
    scan_limit = max(int(announced or 0) * 5, 3000)
    seen = 0
    scanned = 0
    while True:
        r = jv.JVRead("", 110000, "")
        code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
        if code == 0:
            break
        if code == -1:
            jv.JVSkip()
            continue
        if code == -3:
            time.sleep(0.25)
            continue
        if code < 0:
            print(f"過去走の読み込みを中断しました（コード {code}）。")
            break
        scanned += 1
        if scanned >= scan_limit:
            print("過去走の走査を読み込み件数で打ち切りました。")
            break
        if scanned % 20000 == 0:
            print(f"過去走を {scanned} 件走査し、対象は {seen} 件です。")
        text = buff if isinstance(buff, str) else str(buff or "")
        if text[:2] not in {"RA", "SE", "HR"}:
            continue
        raw = strip_newline(jv_text_to_bytes(text, code))
        if len(raw) < 19:
            continue
        ymd = text_of(raw, 12, 8)
        if ymd.isdigit() and (ymd < start_ymd or ymd > end_ymd):
            continue
        if text[:2] == "SE" and text_of(raw, 41, 36) not in wanted:
            continue
        if text_of(raw, 20, 2) not in VENUES and text[:2] in {"RA", "SE", "HR"}:
            continue
        bundle.add_bytes(raw)
        seen += 1
        if seen % 5000 == 0:
            print(f"過去走を {seen} 件保持しています。")
    jv.JVClose()
    rows = rows_from_bundle(bundle)
    if not rows:
        print("直す過去走はありませんでした。")
        return
    print(f"過去走 {len(rows)} 件のタイム・スピード指数・父名を更新します。")
    upsert(rows, env)


def form_history(url: str, key: str, day: str, names: list[str]) -> dict[str, list[dict]]:
    """日付索引で遡る。馬名だけの検索は索引が無く、成績60万行で時間切れになる。"""
    pending = [name for name in dict.fromkeys(names) if name]
    found: dict[str, list[dict]] = {name: [] for name in pending}
    cursor = day
    select = "date,horse,sire,jockey,finish,distance,venue,surface,running_style,finish_time_sec,track_condition,interval,pci"
    for _step in range(4):
        if not pending:
            break
        start = _shift_day(cursor, -120)
        failed = False
        for offset in range(0, len(pending), 25):
            chunk = pending[offset : offset + 25]
            quoted = ",".join(urllib.parse.quote(name) for name in chunk)
            path = (
                f"race_entries?select={select}&date=gte.{start}&date=lt.{cursor}"
                f"&horse=in.({quoted})&finish=gt.0&order=date.desc&limit=1000"
            )
            page = _form_page(url, key, path)
            if page is None:
                failed = True
                break
            for item in page:
                if not isinstance(item, dict):
                    continue
                horse = str(item.get("horse") or "")
                if horse in found:
                    found[horse].append(item)
        if failed:
            break
        pending = [name for name in pending if len(found[name]) < 6]
        cursor = start
    for name, starts in found.items():
        starts.sort(key=lambda item: str(item.get("date") or ""), reverse=True)
        found[name] = starts[:8]
    return found


def enrich_priors(rows: list[dict], env: dict[str, str]) -> None:
    """前走日から間隔・継続回数・前走着順を付ける。失敗しても出馬表の登録は続ける。"""
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        return
    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        name = str(row.get("horse") or "")
        day = str(row.get("race_id") or "").split("|", 1)[0]
        if name and len(day) == 10:
            grouped[day].append(row)
    for day, group in grouped.items():
        history = form_history(url, key, day, [str(row.get("horse") or "") for row in group])
        for row in group:
            starts = history.get(str(row.get("horse") or ""), [])
            # 前走が無い馬だけキーを欠くと、一括登録が PGRST102 で落ちる。
            row["layoff_starts"] = 0
            row["layoff_places"] = 0
            if not starts:
                continue
            latest = starts[0]
            row["interval"] = interval_label(_days_between(str(latest.get("date") or "")[:10], day))
            finish = latest.get("finish")
            if isinstance(finish, int) and finish > 0:
                row["prev_finish"] = finish
            previous_distance = latest.get("distance")
            if isinstance(previous_distance, int):
                row["distance_change"] = distance_change(previous_distance, int(row.get("distance") or 0))
            row["ride_streak"] = ride_streak_label(_same_jockeys(str(row.get("jockey") or ""), starts), True)
            dominant_style = resolve_dominant_running_style(starts, str(row.get("running_style") or "先行"))
            if dominant_style in VALID_RUNNING_STYLES:
                row["running_style"] = dominant_style
            named = next(
                (str(item.get("sire") or "").strip() for item in starts if str(item.get("sire") or "").strip() not in {"", "不明"}),
                "",
            )
            if named and str(row.get("sire") or "") in {"", "不明"}:
                row["sire"] = named
            # 旧DB speed_index 列（120張り付き）は一切読まず、常に新 csi15 式で算出する。
            computed_prev_speed = speed_index_of(
                latest.get("distance"),
                latest.get("surface"),
                latest.get("track_condition"),
                latest.get("finish_time_sec"),
            )
            row["prev_speed_index"] = computed_prev_speed
            same = [
                item
                for item in starts
                if item.get("venue") == row.get("venue")
                and item.get("surface") == row.get("surface")
                and item.get("distance") == row.get("distance")
                and (
                    speed_index_of(
                        item.get("distance"), item.get("surface"), item.get("track_condition"), item.get("finish_time_sec")
                    )
                    or 0
                )
                >= SPEED_INDEX_MIN
            ]
            if same:
                best = min(same, key=lambda item: float(item["finish_time_sec"]))
                row["best_course_time_sec"] = float(best["finish_time_sec"])
                going = str(best.get("track_condition") or "")
                if going in {"良", "稍重", "重", "不良"}:
                    row["best_course_going"] = going
            layoff = [item for item in starts if item.get("interval") == "休み明け"]
            row["layoff_starts"] = len(layoff)
            row["layoff_places"] = sum(1 for item in layoff if int(item.get("finish") or 99) <= 3)


def enrich_entry_cushion(rows: list[dict], env: dict[str, str]) -> None:
    """確定成績取り込み時に、芝レースで未設定の cushion を同日の upcoming_races.cushion_value から引き継ぐ。"""
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        return
    missing_dates = sorted(
        {
            str(row.get("date") or "")[:10]
            for row in rows
            if row.get("surface") == "芝" and row.get("cushion") is None and len(str(row.get("date") or "")) >= 10
        }
    )
    if not missing_dates:
        return
    cushion_by_day_venue: dict[tuple[str, str], float] = {}
    for day in missing_dates:
        next_day_iso = _shift_day(day, 1)
        path = (
            f"upcoming_races?select=race_id,venue,surface,cushion_value"
            f"&race_id=gte.{day}&race_id=lt.{next_day_iso}&surface=eq.{urllib.parse.quote('芝')}&limit=1000"
        )
        page = _form_page(url, key, path)
        for item in page or []:
            if not isinstance(item, dict):
                continue
            val = item.get("cushion_value")
            venue = str(item.get("venue") or "").strip()
            if venue and isinstance(val, (int, float)) and val > 0:
                cushion_by_day_venue[(day, venue)] = float(val)
    if not cushion_by_day_venue:
        return
    filled = 0
    for row in rows:
        if row.get("surface") != "芝" or row.get("cushion") is not None:
            continue
        day = str(row.get("date") or "")[:10]
        venue = str(row.get("venue") or "").strip()
        val = cushion_by_day_venue.get((day, venue))
        if val is not None:
            row["cushion"] = val
            filled += 1
    if filled:
        print(f"確定成績へ当日クッション値を {filled} 頭補完しました。")


def enrich_entry_prev_surface(rows: list[dict], env: dict[str, str]) -> None:
    """短期差分取り込み時に前走馬場種別（prev_surface）が欠けている出走をDBの直前走から補完する。"""
    url = env.get("NEXT_PUBLIC_SUPABASE_URL", "").rstrip("/")
    key = service_key(env)
    if not url or not key:
        return
    grouped: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        if row.get("prev_surface"):
            continue
        name = str(row.get("horse") or "").strip()
        day = str(row.get("date") or "")[:10]
        if name and len(day) == 10:
            grouped[day].append(row)
    for day, group in grouped.items():
        history = form_history(url, key, day, [str(row.get("horse") or "") for row in group])
        for row in group:
            starts = history.get(str(row.get("horse") or ""), [])
            if not starts:
                continue
            prev_surf = str(starts[0].get("surface") or "").strip()
            if prev_surf in {"芝", "ダート", "障害"}:
                row["prev_surface"] = prev_surf


def freeze_marks(dates: list[str]) -> None:
    if not dates:
        print("固定する出馬表がないため、推奨印は保存しません。")
        return
    script = ROOT / "scripts" / "freeze-marks.ts"
    flags = " ".join(f"--date {day}" for day in dates)
    command = f'npx --yes tsx "{script}" {flags}'
    print(f"推奨印を発走前データとして固定します（{', '.join(dates)}）。")
    completed = subprocess.run(command, cwd=ROOT, shell=True)
    if completed.returncode != 0:
        print("推奨印の固定保存に失敗しました。成績と出馬表の登録は完了しています。")
        print("Supabase の SQL Editor で supabase/ai_mark_logs.sql を実行してから、同じコマンドを再実行してください。")


def local_career_rows_from_bundle(bundle: Bundle) -> list[dict]:
    """DIFN の地方競馬 RA / SE から、成績表表示専用の career_local_starts 行を組み立てる。"""
    runners_in_race: dict[tuple, int] = defaultdict(int)
    for runner in bundle.runners.values():
        runners_in_race[runner["race_key"]] += 1

    rows: list[dict] = []
    for runner in bundle.runners.values():
        race = bundle.races.get(runner["race_key"])
        if not race or not race.get("date"):
            continue
        venue_code = str(race.get("venue_code") or "")
        if venue_code not in LOCAL_VENUES:
            continue
        finish = int(runner.get("finish") or 0)
        horse = str(runner.get("horse") or "").strip()
        if finish <= 0 or not horse:
            continue
        umaban = int(runner.get("umaban") or 0)
        field_size = int(race.get("field_size") or 0) or runners_in_race[runner["race_key"]] or None
        bw = int(runner.get("body_weight") or 0)
        body_weight = bw if 300 <= bw <= 600 else None
        weight_diff = int(runner["weight_diff"]) if body_weight is not None and runner.get("weight_diff") is not None else None
        last_3f = runner.get("last_3f")
        if last_3f is not None and not (20.0 <= float(last_3f) <= 60.0):
            last_3f = None
        pop = int(runner.get("popularity") or 0)
        gate = int(runner.get("gate") or 0)
        rows.append(
            {
                "id": f"{race['date'].replace('-', '')}-{venue_code}-{int(race['race_no']):02d}-{umaban:02d}",
                "date": race["date"],
                "venue": LOCAL_VENUES[venue_code],
                "venue_code": venue_code,
                "race_no": int(race["race_no"]),
                "race_name": official_race_name(race),
                "grade_code": str(race.get("grade_code") or "").strip() or None,
                "horse": horse,
                "surface": race.get("surface") or "ダート",
                "distance": int(race.get("distance") or 0),
                "direction": race.get("direction") or "右",
                "field_size": field_size,
                "gate": gate if 1 <= gate <= 8 else None,
                "horse_number": umaban if 1 <= umaban <= 18 else None,
                "finish": finish,
                "popularity": pop if 1 <= pop <= 18 else None,
                "finish_time_sec": runner.get("finish_time_sec"),
                "time_diff_sec": runner.get("time_diff_sec"),
                "jockey": str(runner.get("jockey") or "").strip() or None,
                "impost": runner.get("impost"),
                "body_weight": body_weight,
                "weight_diff": weight_diff,
                "track_condition": race.get("track_condition") or None,
                "last_3f": last_3f,
                "opponent": str(runner.get("opponent") or "").strip() or None,
            }
        )
    rows.sort(key=lambda item: (item["date"], item["id"]), reverse=True)
    return rows


def sync_local_career_starts(open_from: str, env: dict[str, str], dry_run: bool = False) -> int:
    """JV-Link の DIFN から地方競馬（NAR）の確定成績を読み、career_local_starts へ upsert する。"""
    try:
        import win32com.client
    except ImportError:
        print("地方成績同期をスキップしました（pywin32 / 32bit Python が必要です）。")
        return 0
    jv = win32com.client.Dispatch("JVDTLab.JVLink")
    if jv.JVInit("UNKNOWN") != 0:
        print("地方成績同期をスキップしました（JVInit 失敗）。")
        return 0
    res = jv.JVOpen("DIFN", f"{open_from}000000", 1, 0, 0, "")
    opened = res[0] if isinstance(res, tuple) else res
    if opened == -1:
        jv.JVClose()
        print("地方成績の該当データはありませんでした。")
        return 0
    if opened != 0:
        jv.JVClose()
        print(f"地方成績の JVOpen(DIFN) をスキップしました（コード {opened}）。")
        return 0
    bundle = Bundle()
    try:
        while True:
            r = jv.JVRead("", 110000, "")
            code, buff = (r[0], r[1]) if isinstance(r, tuple) else (r, "")
            if code == 0:
                break
            if code == -1:
                jv.JVSkip()
                continue
            if code == -3:
                time.sleep(0.2)
                continue
            if code < 0:
                print(f"地方成績の JVRead を中断しました（コード {code}）。")
                break
            text = buff if isinstance(buff, str) else str(buff or "")
            kind = text[:2]
            if kind not in {"RA", "SE"}:
                continue
            raw = strip_newline(jv_text_to_bytes(text, code))
            vc = text_of(raw, 20, 2)
            if vc not in LOCAL_VENUES:
                continue
            if kind == "RA":
                bundle.add_ra(raw)
            else:
                bundle.add_se(raw)
    finally:
        jv.JVClose()
    local_rows = local_career_rows_from_bundle(bundle)
    if not local_rows:
        print("同期対象の地方成績はありませんでした。")
        return 0
    print(f"地方成績 {len(local_rows)} 走を抽出しました（{open_from} 以降）。")
    if dry_run:
        print("登録はしていません（--dry-run）。")
        return len(local_rows)
    try:
        upsert_rows("career_local_starts", local_rows, env, "地方成績")
        print(f"地方成績 {len(local_rows)} 走を career_local_starts へ登録しました。")
    except Exception as error:
        print(
            f"地方成績のDB登録をスキップしました（supabase/career_local_starts.sql 未適用または通信エラー: {error}）。"
        )
    return len(local_rows)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="JRA-VAN の成績を Supabase の race_entries へ登録します。")
    parser.add_argument("--test", action="store_true", help="模擬10走を作り、秘密キーがあれば登録する")
    parser.add_argument("--jv", type=Path, help="JV-Data の固定長ファイル、またはそのフォルダ")
    parser.add_argument("--csv", type=Path, help="1行1出走の CSV、または CSV フォルダ")
    parser.add_argument("--jvlink", action="store_true", help="この PC の JV-Link から読む")
    parser.add_argument("--from", dest="from_date", default="", help="レース日の開始 YYYYMMDD。空なら10年前。重賞は10年、それ以外は5年より古い行は残さない")
    parser.add_argument("--to", dest="to_date", default="", help="このレース日までを残す YYYYMMDD")
    parser.add_argument("--open-from", dest="open_from", default="", help="JV-Link の取得開始点 YYYYMMDD。空なら --from と同じ。出馬表は公開日、成績は開催日より前でもよい")
    parser.add_argument("--setup", action="store_true", help="JV-Link のセットアップ（過去蓄積）を取る。時間がかかります")
    parser.add_argument("--freeze", action="store_true", help="取り込んだ出馬表から AI 推奨印と注目馬10選を ai_mark_logs に固定保存する")
    parser.add_argument("--skip-freeze", action="store_true", help="import_jravan.py 内の freeze_marks 実行をスキップ（後続のAI推論後に実行する用途）")
    parser.add_argument("--weights", action="store_true", help="速報（馬体重・馬場・取消・騎手変更）だけを upcoming_races に反映する。発走10分前を過ぎたレースの印は上書きしない")
    parser.add_argument("--cleanup", action="store_true", help="平場5年・重賞10年より古い race_entries と、実行日から5年より古い ai_mark_logs を削除する")
    parser.add_argument("--dry-run", action="store_true", help="組み立てるだけで登録しない")
    parser.add_argument("--dump", type=Path, help="組み立てた行を CSV に書き出す")
    parser.add_argument("--delete-demo", action="store_true", help="初期デモ R001〜R150 だけを削除する。本番 id は対象外")
    parser.add_argument("--local-career", action="store_true", help="DIFN から地方競馬の確定成績のみを抽出し career_local_starts へ同期する")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    modes = sum(bool(item) for item in (args.test, args.jv, args.csv, args.jvlink, args.delete_demo, args.local_career))
    if modes != 1:
        print("--test、--jv、--csv、--jvlink、--delete-demo、--local-career のどれか一つを指定してください。", file=sys.stderr)
        return 2
    if args.delete_demo:
        delete_initial_demo(load_env(ENV_PATH))
        return 0
    if args.local_career:
        open_from = args.open_from or args.from_date or (date.today() - timedelta(days=365 * 3)).strftime("%Y%m%d")
        if len(open_from) != 8 or not open_from.isdigit():
            print("--open-from / --from は YYYYMMDD で指定してください。", file=sys.stderr)
            return 2
        sync_local_career_starts(open_from, load_env(ENV_PATH), dry_run=args.dry_run)
        return 0
    if args.weights:
        if not args.jvlink:
            print("--weights は --jvlink と一緒に指定してください。", file=sys.stderr)
            return 2
        today = date.today().strftime("%Y%m%d")
        opened = args.open_from or today
        race_from = args.from_date or today
        race_to = args.to_date or today
        for label, value in (("--open-from", opened), ("--from", race_from), ("--to", race_to)):
            if len(value) != 8 or not value.isdigit():
                print(f"{label} は YYYYMMDD で指定してください。", file=sys.stderr)
                return 2
        env = load_env(ENV_PATH)
        start_iso = iso_from_ymd(race_from)
        end_iso = iso_from_ymd(next_day(race_to))
        target_keys: list[str] = []
        local_ids = _local_race_ids_for_range(start_iso, end_iso)
        if local_ids:
            target_keys = race_keys_from_upcoming([{"race_id": rid} for rid in local_ids])
        else:
            try:
                saved_rows = fetch_upcoming_day(env, start_iso, end_iso)
                target_keys = race_keys_from_upcoming(saved_rows)
            except Exception:
                target_keys = []
        bundle = read_jvlink(opened, race_from, race_to, False, weights_only=True, target_race_keys=target_keys)
        print(
            f"速報を読みました。馬体重 {len(bundle.weights)}、単勝オッズ {len(bundle.odds)}、馬場 {len(bundle.goings)}、"
            f"取消 {len(bundle.scratches)}、騎手変更 {len(bundle.jockeys)}。"
        )
        if args.dry_run:
            print("登録はしていません（--dry-run）。")
            return 0
        dates = apply_live_board(bundle, env, iso_from_ymd(race_from), iso_from_ymd(next_day(race_to)))
        if _LAST_LIVE_DB_ABORTED:
            print("DB無応答が続いているため、今回の確定着順・払戻DB登録はスキップします（事前保存ファイルは更新済み）。")
        else:
            save_live_results(bundle, load_env(ENV_PATH))
            if not args.skip_freeze:
                freeze_marks(dates)
            try:
                save_confirmed_payouts(opened, race_from, race_to, load_env(ENV_PATH))
            except Exception as error:
                print(f"追加確定払戻の確認はスキップしました（{error}）。速報の反映は完了しています。")
        return 0
    start, flat_start, stakes_start = resolve_window(args.from_date)
    if args.to_date and (len(args.to_date) != 8 or not args.to_date.isdigit()):
        print("--to は YYYYMMDD で指定してください。", file=sys.stderr)
        return 2
    payouts: list[dict] = []
    upcoming: list[dict] = []
    card_blood: set[str] = set()
    card_masters: dict[str, dict] = {}
    if args.test:
        rows = test_rows()
    elif args.jv:
        bundle = read_jv_path(args.jv)
        upcoming = upcoming_rows_from_bundle(bundle)
        rows = rows_from_bundle(bundle)
        payouts = bundle.exported_payouts
    elif args.csv:
        rows = read_csv_path(args.csv)
    else:
        opened = args.open_from or start
        if len(opened) != 8 or not opened.isdigit():
            print("--open-from は YYYYMMDD で指定してください。", file=sys.stderr)
            return 2
        bundle = read_jvlink(opened, start, args.to_date or None, args.setup)
        card_blood = {
            str(runner.get("blood_id") or "")
            for runner in list(bundle.cards.values()) + list(bundle.runners.values())
            if str(runner.get("blood_id") or "").strip("0")
        }
        card_masters = {key: dict(value) for key, value in bundle.horses.items()}
        upcoming = upcoming_rows_from_bundle(bundle)
        rows = rows_from_bundle(bundle)
        payouts = bundle.exported_payouts
    before = len(rows)
    rows = keep_in_range(rows, start, flat_start, stakes_start, args.to_date)
    if before != len(rows):
        print(
            f"期間外の {before - len(rows)} 走を除きました。"
            f"平場は {flat_start} 以降、重賞は {stakes_start} 以降です。"
        )
    print_summary(rows)
    if upcoming:
        dates = sorted({row["race_id"].split("|", 1)[0] for row in upcoming})
        races = sorted({row["race_id"] for row in upcoming})
        print(f"出馬表 {len(upcoming)} 頭、{len(races)} レース（{dates[0]} 〜 {dates[-1]}）。同じ id は上書きします。")
        if len(races) <= 12:
            print("対象レース: " + " / ".join(races))
    if args.dump:
        dump_csv(rows, args.dump)
        print(f"CSV を書き出しました: {args.dump}")
    if args.dry_run:
        print("登録はしていません（--dry-run）。古い出走の削除もしません。")
        return 0
    env = load_env(ENV_PATH)
    if rows:
        if not args.test and _short_window(args.from_date, args.to_date):
            try:
                enrich_entry_prev_surface(rows, env)
            except Exception as error:
                print(f"前走馬場種別の補完は飛ばしました（{error}）。")
            try:
                enrich_entry_cushion(rows, env)
            except Exception as error:
                print(f"確定成績クッション値の補完は飛ばしました（{error}）。")
        upsert(rows, env)
        print("Supabase への登録が完了しました。同じ id は上書きされます。")
    else:
        print("今回の期間に登録する出走はありません。")
    if payouts:
        kept_dates = {str(row.get("date") or "")[:10] for row in rows}
        payouts = [item for item in payouts if str(item.get("date") or "")[:10] in kept_dates]
    if payouts and not args.test:
        upsert_payouts(payouts, env)
        print(f"確定払戻 {len(payouts)} レースを登録しました。同じ払戻 id は上書きします。")
    if not upcoming and not args.test and _short_window(args.from_date, args.to_date):
        saved = fetch_saved_card(env, iso_from_ymd(args.from_date), iso_from_ymd(next_day(args.to_date)))
        if saved:
            upcoming = saved
            print(f"JV に開催日の出馬表が無かったため、登録済みの {len(saved)} 頭を更新します。")
    if upcoming and not args.test and _short_window(args.from_date, args.to_date):
        try:
            fill_sires_by_name(upcoming)
        except Exception as error:
            print(f"種牡馬マスタの補完は飛ばしました（{error}）。")
        try:
            refresh_card_results({str(row.get("horse") or "") for row in upcoming}, env, args.from_date)
        except Exception as error:
            print(f"過去走タイムの直しは飛ばしました（{error}）。出馬表の登録は続けます。")
    if upcoming and not args.test:
        try:
            enrich_priors(upcoming, env)
        except Exception as error:
            print(f"前走斤量と休み明けの付与は飛ばしました（{error}）。")
        sync_upcoming_rows(upcoming, env)
        print("出馬表を登録しました。同じ馬は上書きされ、二重にはなりません。")
    if args.jvlink and not args.test and not args.dry_run:
        local_open = (date.today() - timedelta(days=60)).strftime("%Y%m%d")
        try:
            sync_local_career_starts(local_open, env, dry_run=False)
        except Exception as error:
            print(f"地方成績の自動同期はスキップしました（{error}）。")
    if args.freeze and not args.skip_freeze and not args.test:
        dates = {row["race_id"].split("|", 1)[0] for row in upcoming}
        if args.to_date and len(args.to_date) == 8 and args.to_date.isdigit():
            dates.add(iso_from_ymd(args.to_date))
        freeze_marks(sorted(dates))
    if args.test:
        print("テスト実行では、古い出走は削除しません。")
    elif args.cleanup:
        try:
            delete_outside(iso_from_ymd(flat_start), iso_from_ymd(stakes_start), env)
            delete_old_roi_logs(env)
        except RuntimeError as error:
            print(f"古い出走の削除中にエラーが発生したためスキップしました（成績・払戻の登録は完了しています）: {error}")
        try:
            scripts_dir = str(Path(__file__).resolve().parent)
            if scripts_dir not in sys.path:
                sys.path.insert(0, scripts_dir)
            from cleanup_db import run_cleanup as run_safe_db_cleanup

            run_safe_db_cleanup(env=env, dry_run=False)
        except Exception as error:
            print(
                f"一時キャッシュ・期限切れ予測の自動クリーンアップでエラーが発生したためスキップしました"
                f"（メイン取り込みは正常完了）: {error}"
            )
    else:
        print("古い出走の削除はしていません。日曜の自動実行が --cleanup を付けます。")
    if args.test:
        print("テスト行の id は JVTEST01 から JVTEST10 です。不要なら SQL Editor で削除できます。")
        print("delete from public.race_entries where id like 'JVTEST%';")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        raise SystemExit(1)
