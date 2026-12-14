"""
厳密 Point-in-Time (PIT) 独自スピード指数（csi15）算出ユーティリティ。

- 基準タイム: 過去5年（1,826日）の良馬場 1〜3着馬走破タイムから極端なスローペース（平均+2SD以上）を除外した平均。
  条件キー: (venue, surface, distance, race_class) → 段階フォールバック。
- 距離指数: 1000 / 基準タイム(秒)
- 馬場差補正: 同日・同場・同馬場種別の発走前確定レース (race_no < current_race_no) と
  前日までの直近14日同場・同馬場状態の中央値を経験ベイズ加重 w = n / (n + 2)。
- 独自スピード指数: (基準タイム - 走破タイム) * 距離指数 + 馬場差補正 + (負担重量 - 55.0) * 1.5 + 80
"""

from __future__ import annotations

from collections import defaultdict, deque
from datetime import date as dt_date
import math
from typing import Any

import numpy as np
import pandas as pd

BASE_WINDOW_DAYS = 1826
BASE_MIN_OBS = 15
RECENT_BIAS_DAYS = 14
DEFAULT_IMPOST_COEFF = 1.5
SPEED_INDEX_BASE_CONST = 80.0


def _norm_text(val: Any) -> str:
    if val is None or (isinstance(val, float) and math.isnan(val)):
        return ""
    s = str(val).strip()
    return "" if s in ("", "不明", "nan", "None") else s


def norm_horse_name(val: Any) -> str:
    return _norm_text(val).replace(" ", "").replace("\u3000", "")


def normalize_race_class(val: Any) -> str:
    s = _norm_text(val)
    if not s:
        return ""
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
    if s in ("G1", "G2", "G3", "重賞") or "重賞" in s:
        return "重賞"
    if s in ("OP", "L") or "オープン" in s:
        return "OP"
    return s


def _parse_ord(date_str: str) -> int:
    return dt_date.fromisoformat(date_str[:10]).toordinal()


class SlidingBaseTimeStore:
    def __init__(self, window_days: int = BASE_WINDOW_DAYS, min_obs: int = BASE_MIN_OBS):
        self.window_days = window_days
        self.min_obs = min_obs
        self.l1: dict[tuple[str, str, int, str], deque[tuple[int, float]]] = defaultdict(deque)
        self.l2: dict[tuple[str, str, int], deque[tuple[int, float]]] = defaultdict(deque)
        self.l3: dict[tuple[str, int, str], deque[tuple[int, float]]] = defaultdict(deque)
        self.l4: dict[tuple[str, int], deque[tuple[int, float]]] = defaultdict(deque)
        self._day_cache_ord = -1
        self._day_cache: dict[tuple[str, str, int, str], float] = {}

    def _prune_and_mean(self, dq: deque[tuple[int, float]], cur_ord: int) -> float | None:
        cutoff = cur_ord - self.window_days
        while dq and dq[0][0] < cutoff:
            dq.popleft()
        if len(dq) < self.min_obs:
            return None
        arr = np.fromiter((v for _, v in dq), dtype=np.float64, count=len(dq))
        mu = float(arr.mean())
        sd = float(arr.std())
        if sd > 0:
            mask = (arr <= mu + 2.0 * sd) & (arr >= mu - 3.0 * sd)
            if mask.sum() >= 5:
                arr = arr[mask]
        return float(arr.mean())

    def get_base_time(self, cur_ord: int, venue: str, surface: str, dist: int, cls: str) -> float:
        if cur_ord != self._day_cache_ord:
            self._day_cache_ord = cur_ord
            self._day_cache.clear()
        k1 = (venue, surface, dist, cls)
        cached = self._day_cache.get(k1)
        if cached is not None:
            return cached
        val = self._prune_and_mean(self.l1[k1], cur_ord)
        if val is None:
            val = self._prune_and_mean(self.l2[(venue, surface, dist)], cur_ord)
        if val is None:
            val = self._prune_and_mean(self.l3[(surface, dist, cls)], cur_ord)
        if val is None:
            val = self._prune_and_mean(self.l4[(surface, dist)], cur_ord)
        if val is None:
            speed = 16.95 if surface == "芝" else 16.05
            val = dist / speed
        self._day_cache[k1] = val
        return val

    def add_good_podium(self, d_ord: int, venue: str, surface: str, dist: int, cls: str, time_sec: float) -> None:
        self.l1[(venue, surface, dist, cls)].append((d_ord, time_sec))
        self.l2[(venue, surface, dist)].append((d_ord, time_sec))
        self.l3[(surface, dist, cls)].append((d_ord, time_sec))
        self.l4[(surface, dist)].append((d_ord, time_sec))


def compute_pit_csi_history(
    hist_df: pd.DataFrame,
    impost_coeff: float = DEFAULT_IMPOST_COEFF,
    cutoff_date: str | None = None,
) -> tuple[pd.DataFrame, dict[str, list[tuple[str, str, float]]]]:
    """
    過去確定レース DataFrame から全行の厳密PIT独自スピード指数と、
    馬別履歴 `horse_norm -> [(date_str, surface, csi15), ...]` を返す。
    cutoff_date が指定された場合は `date < cutoff_date` のみを対象とする。
    """
    needed = ["id", "date", "venue", "surface", "distance", "race_class", "track_condition", "horse", "impost", "finish_time_sec", "finish"]
    work = hist_df[[c for c in needed if c in hist_df.columns]].copy()
    work["date_str"] = work["date"].astype(str).str[:10]
    if cutoff_date:
        work = work[work["date_str"] < cutoff_date[:10]].copy()
    if work.empty:
        return pd.DataFrame(columns=["id", "csi15_prev1", "csi15_avg3", "csi15_max3"]), {}

    work["race_key"] = work["id"].astype(str).str[:14]
    work["race_no"] = pd.to_numeric(work["id"].astype(str).str[12:14], errors="coerce").fillna(0).astype(int)
    work["horse_no"] = pd.to_numeric(work["id"].astype(str).str[15:17], errors="coerce").fillna(0).astype(int)
    work["cls_norm"] = work["race_class"].map(normalize_race_class)
    work["horse_norm"] = work["horse"].map(norm_horse_name)
    work = work.sort_values(["date_str", "venue", "race_no", "horse_no"], kind="mergesort").reset_index(drop=True)

    n = len(work)
    dates = work["date_str"].to_numpy()
    venues = work["venue"].to_numpy()
    surfaces = work["surface"].to_numpy()
    dists = pd.to_numeric(work["distance"], errors="coerce").fillna(0).to_numpy(dtype=np.int32)
    clss = work["cls_norm"].to_numpy()
    goings = work["track_condition"].fillna("良").to_numpy()
    rks = work["race_key"].to_numpy()
    horses = work["horse_norm"].to_numpy()
    imposts = pd.to_numeric(work["impost"], errors="coerce").to_numpy(dtype=np.float64)
    times = pd.to_numeric(work["finish_time_sec"], errors="coerce").to_numpy(dtype=np.float64)
    finishes = pd.to_numeric(work["finish"], errors="coerce").fillna(0).to_numpy(dtype=np.int32)

    base_store = SlidingBaseTimeStore()
    recent_bias: dict[tuple[str, str, str], deque[tuple[int, float]]] = defaultdict(deque)
    going_bias: dict[tuple[str, str], deque[tuple[int, float]]] = defaultdict(deque)
    horse_hist: dict[str, list[tuple[str, str, float]]] = defaultdict(list)

    out_prev1 = np.full(n, np.nan, dtype=np.float64)
    out_avg3 = np.full(n, np.nan, dtype=np.float64)
    out_max3 = np.full(n, np.nan, dtype=np.float64)

    unique_dates, start_idx = np.unique(dates, return_index=True)
    end_idx = np.append(start_idx[1:], n)

    for cur_date, s_idx, e_idx in zip(unique_dates, start_idx, end_idx):
        cur_ord = _parse_ord(cur_date)
        same_day_bias: dict[tuple[str, str], list[float]] = defaultdict(list)
        day_good_podiums: list[tuple[str, str, int, str, float]] = []
        day_race_biases: list[tuple[str, str, str, float]] = []
        day_horse_updates: list[tuple[str, str, float]] = []

        idx = s_idx
        while idx < e_idx:
            rk = rks[idx]
            r_end = idx + 1
            while r_end < e_idx and rks[r_end] == rk:
                r_end += 1

            v = str(venues[idx])
            surf = str(surfaces[idx])
            dist = int(dists[idx])
            cls = str(clss[idx])
            going = str(goings[idx])
            is_flat = surf in ("芝", "ダート")

            base_time = float("nan")
            dist_idx = float("nan")
            bias_pts = 0.0
            if is_flat and dist > 0:
                base_time = base_store.get_base_time(cur_ord, v, surf, dist, cls)
                dist_idx = 1000.0 / base_time

                rb_dq = recent_bias[(v, surf, going)]
                while rb_dq and rb_dq[0][0] < cur_ord - RECENT_BIAS_DAYS:
                    rb_dq.popleft()
                if len(rb_dq) >= 2:
                    mu_prior = float(np.median([x[1] for x in rb_dq]))
                else:
                    gb_dq = going_bias[(surf, going)]
                    while gb_dq and gb_dq[0][0] < cur_ord - BASE_WINDOW_DAYS:
                        gb_dq.popleft()
                    if len(gb_dq) >= 10:
                        mu_prior = float(np.median([x[1] for x in gb_dq]))
                    else:
                        mu_prior = 0.0 if going == "良" else (5.0 if going == "稍重" else (11.0 if going == "重" else 17.0))

                today_list = same_day_bias[(v, surf)]
                n_today = len(today_list)
                if n_today > 0:
                    w_today = n_today / (n_today + 2.0)
                    bias_pts = w_today * float(np.mean(today_list)) + (1.0 - w_today) * mu_prior
                else:
                    bias_pts = mu_prior
                bias_pts = max(-25.0, min(45.0, bias_pts))

            race_podium_diffs: list[float] = []
            for i in range(idx, r_end):
                h = str(horses[i])
                hist = horse_hist.get(h)
                if hist:
                    vals = [x[2] for x in hist if math.isfinite(x[2])]
                    if vals:
                        out_prev1[i] = vals[-1]
                        l3 = vals[-3:]
                        out_avg3[i] = sum(l3) / len(l3)
                        out_max3[i] = max(l3)

                fin = int(finishes[i])
                t_sec = float(times[i])
                imp = float(imposts[i]) if math.isfinite(imposts[i]) else 55.0
                if is_flat and fin > 0 and math.isfinite(t_sec) and t_sec > 0 and dist > 0:
                    pace = dist / t_sec
                    if 10.0 <= pace <= 20.0 and math.isfinite(base_time) and math.isfinite(dist_idx):
                        csi = (base_time - t_sec) * dist_idx + bias_pts + (imp - 55.0) * impost_coeff + SPEED_INDEX_BASE_CONST
                        day_horse_updates.append((h, surf, csi))
                        if 1 <= fin <= 3:
                            race_podium_diffs.append((t_sec - base_time) * dist_idx)
                            if going == "良":
                                day_good_podiums.append((v, surf, dist, cls, t_sec))

            if is_flat and race_podium_diffs:
                r_diff_med = float(np.median(race_podium_diffs))
                if -35.0 <= r_diff_med <= 55.0:
                    same_day_bias[(v, surf)].append(r_diff_med)
                    day_race_biases.append((v, surf, going, r_diff_med))
            idx = r_end

        for v, surf, dist, cls, t_sec in day_good_podiums:
            base_store.add_good_podium(cur_ord, v, surf, dist, cls, t_sec)
        for v, surf, going, r_diff in day_race_biases:
            recent_bias[(v, surf, going)].append((cur_ord, r_diff))
            going_bias[(surf, going)].append((cur_ord, r_diff))
        for h, surf, csi in day_horse_updates:
            horse_hist[h].append((cur_date, surf, csi))

    res_df = pd.DataFrame(
        {
            "id": work["id"].astype(str).to_numpy(),
            "csi15_prev1": out_prev1,
            "csi15_avg3": out_avg3,
            "csi15_max3": out_max3,
        }
    )
    return res_df, horse_hist


def compute_upcoming_pit_csi15_avg3(
    hist_df: pd.DataFrame,
    upcoming_horses: list[dict[str, Any]],
    race_date: str,
    impost_coeff: float = DEFAULT_IMPOST_COEFF,
) -> dict[str, dict[str, float | int | None]]:
    """
    未確定レースの出走馬リストに対して厳密PIT（date < race_date）の csi15_avg3 とレース内順位を返す。
    返り値: {horse_norm: {"avg3": float|None, "rank": int|None}}
    """
    _, horse_hist = compute_pit_csi_history(hist_df, impost_coeff=impost_coeff, cutoff_date=race_date)
    scores: dict[str, float] = {}
    for row in upcoming_horses:
        h = norm_horse_name(row.get("horse") or row.get("name"))
        if not h or h in scores:
            continue
        hist = horse_hist.get(h)
        if not hist:
            continue
        vals = [x[2] for x in hist if math.isfinite(x[2])]
        if vals:
            l3 = vals[-3:]
            scores[h] = round(sum(l3) / len(l3), 1)

    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
    out: dict[str, dict[str, float | int | None]] = {}
    cur_rank = 0
    prev_val = None
    for idx, (h, val) in enumerate(ranked):
        if val != prev_val:
            cur_rank = idx + 1
            prev_val = val
        out[h] = {"avg3": val, "rank": cur_rank}
    return out
