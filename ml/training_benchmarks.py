"""コース・クラス別 調教基準タイム比較（場所 × コース × クラス）モジュール。

- JRA-VAN の坂路調教 (HC) およびウッドチップ調教 (WC) から、
  場所（栗東・美浦・函館・札幌等）× コース（坂路・CW・南W・ポリ・ダート等）× クラス（新馬・未勝利・1勝・2勝・3勝・OP・重賞）
  ごとの基準タイム（6F〜1F 平均・標準偏差）を自動算出する。
- 学習時は厳密に Point-in-Time（date < current_date の履歴のみ）で基準タイムを算出し、リークをゼロに保つ。
- 予測時は最新の基準タイム表（ml/data/training_benchmarks.json）を用いて、
  好調教判定（加点・タグ）および調教平凡判定（減点・タグ）を返す。
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date as dt_date
import json
import math
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parent
WORKOUTS_PATH = ML_DIR / "data" / "workouts.parquet"
BENCHMARKS_PATH = ML_DIR / "data" / "training_benchmarks.json"

FURLONG_COLS: tuple[str, ...] = ("t6f", "t5f", "t4f", "t3f", "t2f", "t1f")
MIN_GROUP_SAMPLES = 30
# 追い切り（強め〜一杯の時計出し）として異常値（キャンター・超スロー）を除外する上限
PLAUSIBLE_LIMITS: dict[str, tuple[float, float]] = {
    "t6f": (70.0, 105.0),
    "t5f": (58.0, 90.0),
    "t4f": (46.0, 68.0),
    "t3f": (34.0, 52.0),
    "t2f": (21.5, 36.0),
    "t1f": (10.5, 19.0),
}


def benchmark_class_group(race_class: str) -> str:
    s = str(race_class or "").strip()
    if s in ("G1", "G2", "G3", "重賞"):
        return "重賞"
    if s in ("新馬", "未勝利", "1勝", "2勝", "3勝", "OP"):
        return s
    if "新馬" in s:
        return "新馬"
    if "未勝利" in s:
        return "未勝利"
    if "1勝" in s:
        return "1勝"
    if "2勝" in s:
        return "2勝"
    if "3勝" in s:
        return "3勝"
    if "OP" in s or "オープン" in s:
        return "OP"
    return "ALL"


def _is_plausible(col: str, val: float | None) -> bool:
    if val is None or not math.isfinite(val):
        return False
    lo, hi = PLAUSIBLE_LIMITS[col]
    return lo <= val <= hi


def _is_fast_work(course: str, t4f: float | None) -> bool:
    if t4f is None or not math.isfinite(t4f):
        return False
    if course == "坂路":
        return 46.0 <= t4f <= 59.5
    return 46.0 <= t4f <= 61.5


def build_workout_index(workouts_df: pd.DataFrame) -> dict[str, list[dict[str, Any]]]:
    """blood_id -> 日付昇順の調教レコード一覧インデックスを構築する。"""
    if workouts_df is None or workouts_df.empty:
        return {}
    df = workouts_df.copy()
    df["blood_id"] = df["blood_id"].astype(str).str.strip()
    df["date"] = df["date"].astype(str).str.slice(0, 10)
    df["time"] = df["time"].fillna("0000").astype(str)
    df = df.sort_values(["blood_id", "date", "time"], kind="mergesort")

    idx: dict[str, list[dict[str, Any]]] = defaultdict(list)
    # Pre-convert columns to Python lists for fast iteration
    bids = df["blood_id"].tolist()
    dates = df["date"].tolist()
    date_ords = [dt_date.fromisoformat(d).toordinal() for d in dates]
    times = df["time"].tolist()
    locs = df["location"].fillna("").astype(str).tolist()
    courses = df["course"].fillna("").astype(str).tolist()
    f_vals = {
        c: [float(v) if pd.notna(v) and math.isfinite(float(v)) else None for v in pd.to_numeric(df[c], errors="coerce").tolist()]
        for c in ("t6f", "t5f", "t4f", "t3f", "t2f", "t1f", "lap2", "lap1")
    }

    for i in range(len(bids)):
        t4 = f_vals["t4f"][i]
        t1 = f_vals["t1f"][i]
        if not _is_plausible("t4f", t4) or not _is_plausible("t1f", t1):
            continue
        crs = courses[i]
        idx[bids[i]].append(
            {
                "date": dates[i],
                "ord": date_ords[i],
                "time": times[i],
                "location": locs[i],
                "course": crs,
                "t6f": f_vals["t6f"][i] if _is_plausible("t6f", f_vals["t6f"][i]) else None,
                "t5f": f_vals["t5f"][i] if _is_plausible("t5f", f_vals["t5f"][i]) else None,
                "t4f": t4,
                "t3f": f_vals["t3f"][i] if _is_plausible("t3f", f_vals["t3f"][i]) else None,
                "t2f": f_vals["t2f"][i] if _is_plausible("t2f", f_vals["t2f"][i]) else None,
                "t1f": t1,
                "lap2": f_vals["lap2"][i],
                "lap1": f_vals["lap1"][i],
                "is_fast": _is_fast_work(crs, t4),
            }
        )
    return idx


def select_final_workout(
    horse_workouts: list[dict[str, Any]] | None,
    race_ord: int,
) -> tuple[dict[str, Any] | None, int, int | None]:
    """レース日 (race_ord) より厳密に前（1〜10日前）の最終追切と、直近14日間の追切本数を返す。"""
    if not horse_workouts:
        return None, 0, None

    # Binary search upper bound (< race_ord)
    lo, hi = 0, len(horse_workouts)
    while lo < hi:
        mid = (lo + hi) // 2
        if horse_workouts[mid]["ord"] < race_ord:
            lo = mid + 1
        else:
            hi = mid
    end = lo
    if end == 0:
        return None, 0, None

    count_14d = 0
    window_10d: list[dict[str, Any]] = []
    j = end - 1
    while j >= 0:
        w = horse_workouts[j]
        diff = race_ord - w["ord"]
        if diff > 14:
            break
        if diff >= 1:
            count_14d += 1
            if diff <= 10:
                window_10d.append(w)
        j -= 1

    if not window_10d:
        return None, count_14d, None

    # window_10d is sorted newest-first
    # 1) Latest fast timed workout within 1..6 days
    for w in window_10d:
        if (race_ord - w["ord"]) <= 6 and w["is_fast"]:
            return w, count_14d, race_ord - w["ord"]
    # 2) Latest fast timed workout within 1..10 days
    for w in window_10d:
        if w["is_fast"]:
            return w, count_14d, race_ord - w["ord"]
    # 3) Fallback: latest workout within 1..10 days
    best = window_10d[0]
    return best, count_14d, race_ord - best["ord"]


class OnlineTrainingBenchmarks:
    """Point-in-Time 調教基準タイム統計（場所 × コース × クラスごとの 6F〜1F 平均・標準偏差）。"""

    def __init__(self) -> None:
        # key: (location, course, class_group, furlong_col) -> [count, sum, sum_sq]
        self._stats: dict[tuple[str, str, str, str], list[float]] = {}

    def _add(self, key: tuple[str, str, str, str], val: float) -> None:
        arr = self._stats.get(key)
        if arr is None:
            self._stats[key] = [1.0, val, val * val]
        else:
            arr[0] += 1.0
            arr[1] += val
            arr[2] += val * val

    def update(self, workout: dict[str, Any], race_class: str) -> None:
        loc = workout["location"]
        crs = workout["course"]
        cgrp = benchmark_class_group(race_class)
        for col in FURLONG_COLS:
            val = workout.get(col)
            if val is not None and _is_plausible(col, val):
                self._add((loc, crs, cgrp, col), float(val))
                self._add((loc, crs, "ALL", col), float(val))

    def get_mean_std(self, loc: str, crs: str, race_class: str, col: str) -> tuple[float | None, float | None, int]:
        cgrp = benchmark_class_group(race_class)
        arr = self._stats.get((loc, crs, cgrp, col))
        if arr is None or arr[0] < MIN_GROUP_SAMPLES:
            arr = self._stats.get((loc, crs, "ALL", col))
        if arr is None or arr[0] < 10:
            return None, None, 0
        n = arr[0]
        mean = arr[1] / n
        var = max(1e-4, (arr[2] / n) - mean * mean)
        return mean, math.sqrt(var), int(n)

    def compare(self, workout: dict[str, Any], race_class: str) -> dict[str, float]:
        """基準タイムと比較し、プラスが好時計（基準より速い）となる差分と総合Zスコアを返す。"""
        loc = workout["location"]
        crs = workout["course"]
        diffs: dict[str, float] = {}
        z_parts: list[tuple[float, float]] = []

        for col in FURLONG_COLS:
            val = workout.get(col)
            if val is None or not math.isfinite(val):
                diffs[col] = float("nan")
                continue
            mean, std, _n = self.get_mean_std(loc, crs, race_class, col)
            if mean is None or std is None or std <= 0:
                diffs[col] = float("nan")
                continue
            # Positive diff = faster than benchmark (good!)
            d = mean - float(val)
            diffs[col] = d
            if col == "t6f":
                z_parts.append((d / max(std, 0.5), 0.35))
            elif col == "t4f":
                z_parts.append((d / max(std, 0.4), 0.45))
            elif col == "t1f":
                z_parts.append((d / max(std, 0.25), 0.40))

        if z_parts:
            w_sum = sum(w for _, w in z_parts)
            zscore = sum(z * w for z, w in z_parts) / w_sum
            zscore = max(-4.0, min(4.0, zscore))
        else:
            zscore = float("nan")

        lap2 = workout.get("lap2")
        lap1 = workout.get("lap1")
        accel = float(lap2 - lap1) if (lap2 is not None and lap1 is not None) else float("nan")

        return {
            "t6f_diff": diffs["t6f"],
            "t5f_diff": diffs["t5f"],
            "t4f_diff": diffs["t4f"],
            "t3f_diff": diffs["t3f"],
            "t2f_diff": diffs["t2f"],
            "t1f_diff": diffs["t1f"],
            "zscore": zscore,
            "accel_lap": accel,
        }

    def export_table(self) -> dict[str, Any]:
        """場所 × コース × クラス別の基準タイム辞書を JSON 保存可能な形式で出力する。"""
        groups: dict[str, dict[str, Any]] = {}
        for (loc, crs, cgrp, col), arr in sorted(self._stats.items()):
            n = int(arr[0])
            if n < 10:
                continue
            key = f"{loc}|{crs}|{cgrp}"
            if key not in groups:
                groups[key] = {"location": loc, "course": crs, "class_group": cgrp, "furlongs": {}}
            mean = arr[1] / arr[0]
            var = max(1e-4, (arr[2] / arr[0]) - mean * mean)
            groups[key]["furlongs"][col] = {
                "mean": round(mean, 2),
                "std": round(math.sqrt(var), 2),
                "count": n,
            }
        return {
            "version": "training_benchmarks_v1",
            "group_count": len(groups),
            "groups": groups,
        }

    @classmethod
    def from_exported(cls, payload: dict[str, Any]) -> "OnlineTrainingBenchmarks":
        obj = cls()
        for entry in (payload.get("groups") or {}).values():
            loc = entry["location"]
            crs = entry["course"]
            cgrp = entry["class_group"]
            for col, stats in (entry.get("furlongs") or {}).items():
                n = float(stats["count"])
                mean = float(stats["mean"])
                std = float(stats["std"])
                obj._stats[(loc, crs, cgrp, col)] = [n, mean * n, (std * std + mean * mean) * n]
        return obj


def evaluate_training_badge(
    workout: dict[str, Any] | None,
    comp: dict[str, float] | None,
    race_class: str,
) -> dict[str, Any] | None:
    """出走馬の最終追切と基準タイム比較からスコア補正・タグ・説明文（絵文字なし）を返す。"""
    if workout is None or comp is None:
        return None
    z = comp.get("zscore", float("nan"))
    if not math.isfinite(z):
        return None

    loc = workout["location"]
    crs = workout["course"]
    t4 = workout.get("t4f")
    t1 = workout.get("t1f")
    t6 = workout.get("t6f")
    d4 = comp.get("t4f_diff", float("nan"))
    d1 = comp.get("t1f_diff", float("nan"))
    accel = comp.get("accel_lap", float("nan"))

    if z >= 0.85:
        grade = "好調教"
        bonus = 4
        tag = "好調教"
    elif z >= 0.35:
        grade = "調教良好"
        bonus = 2
        tag = ""
    elif z <= -1.0:
        grade = "調教平凡"
        bonus = -4
        tag = "調教平凡"
    elif z <= -0.5:
        grade = "調教やや物足りず"
        bonus = -2
        tag = ""
    else:
        grade = "標準"
        bonus = 0
        tag = ""

    # 基準タイム比のわかりやすい表記（基準より速い = マイナス秒表記、例: 基準比-1.2秒）
    clock_parts = []
    if t6 is not None:
        clock_parts.append(f"6F{t6:.1f}")
    if t4 is not None:
        clock_parts.append(f"4F{t4:.1f}")
    if t1 is not None:
        clock_parts.append(f"1F{t1:.1f}")
    clock_str = "-".join(clock_parts)

    diff_str = ""
    if math.isfinite(d4):
        # d4 > 0 means faster than benchmark (time delta = -d4)
        signed = f"-{d4:.1f}秒" if d4 > 0 else f"+{abs(d4):.1f}秒"
        diff_str = f"（{benchmark_class_group(race_class)}基準比{signed}）"
    accel_str = "・加速ラップ" if math.isfinite(accel) and accel >= 0.3 else ""

    return {
        "location": loc,
        "course": crs,
        "date": workout["date"],
        "t6f": t6,
        "t4f": t4,
        "t1f": t1,
        "diff_4f_vs_bench": round(float(d4), 2) if math.isfinite(d4) else None,
        "diff_1f_vs_bench": round(float(d1), 2) if math.isfinite(d1) else None,
        "zscore": round(float(z), 3),
        "grade": grade,
        "bonus": bonus,
        "tag": tag,
        "summary": f"{loc}{crs} {clock_str}{diff_str}{accel_str}",
    }


def load_benchmarks(path: Path = BENCHMARKS_PATH) -> OnlineTrainingBenchmarks | None:
    if not path.exists():
        return None
    payload = json.loads(path.read_text(encoding="utf-8"))
    return OnlineTrainingBenchmarks.from_exported(payload)
