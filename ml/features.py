"""
AI競馬予想エンジン（翠蹄）用：リーク厳禁・時系列特徴量定義および Point-in-Time 特徴量ビルダー (v2)。

重要ルール:
1. 予測対象レースの確定情報（finish, finish_time_sec, first_3f, last_3f, lap_type,
   pci, pci3, rpci, running_style, win_payout, place_payout, place_odds）は特徴量へ絶対に混ぜない。
2. 過去走・騎手・種牡馬・コース統計・調教基準タイム・海外遠征履歴は、
   必ず「当該レース日（date）より厳密に前（prev_date < date）」の履歴だけから算出する。
3. 欠損値は無理に補完せず NaN のまま保持する。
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

from training_benchmarks import (
    BENCHMARKS_PATH,
    WORKOUTS_PATH,
    OnlineTrainingBenchmarks,
    build_workout_index,
    select_final_workout,
)

ML_DIR = Path(__file__).resolve().parent
OVERSEAS_PATH = ML_DIR / "data" / "overseas_starts.parquet"
FEATURE_VERSION = "pit_features_v2"

# 当該レース終了後でないと判明しない列（特徴量への混入をテストで厳禁する）
POST_RACE_LEAK_COLUMNS: tuple[str, ...] = (
    "finish",
    "finish_time_sec",
    "first_3f",
    "last_3f",
    "lap_type",
    "pci",
    "pci3",
    "rpci",
    "running_style",
    "win_payout",
    "place_payout",
    "place_odds",
)

TARGET_COLUMNS: tuple[str, ...] = (
    "target_win",
    "target_place",
)

MARKET_COLUMNS: tuple[str, ...] = (
    "win_odds_clean",
    "has_valid_odds",
    "market_implied_prob_raw",
    "popularity_clean",
)

META_COLUMNS: tuple[str, ...] = (
    "id",
    "race_key",
    "race_id",
    "date",
    "year",
    "race_name",
    "horse",
    "blood_id",
    "jockey",
    "trainer",
    "sire",
    "broodmare_sire",
    "prev1_date",
)

CATEGORICAL_FEATURES: tuple[str, ...] = (
    "venue",
    "surface",
    "direction",
    "loop",
    "course_code",
    "race_class",
    "track_condition",
    "sex",
    "sire_line",
    "broodmare_sire_line",
    "farm",
    "center",
    "owner",
    "prev1_running_style",
    "rotation_5cat",
    "distance_change_5cat",
    "train_course_type",
)

NUMERIC_FEATURES: tuple[str, ...] = (
    "race_no",
    "month",
    "distance",
    "meeting_day",
    "field_size",
    "actual_field_size",
    "is_named_race",
    "is_turf",
    "is_dirt",
    "is_jump",
    "race_class_level",
    "class_change",
    "is_class_upgrade",
    "gate",
    "horse_number",
    "gate_ratio",
    "age",
    "body_weight",
    "weight_diff",
    "body_weight_diff_abs",
    "impost",
    "impost_diff_from_prev",
    "impost_diff_from_race_mean",
    "cushion",
    # 過去走特徴量（date < current_date のみ）
    "career_starts",
    "career_wins",
    "career_places",
    "career_win_rate_bayes",
    "career_place_rate_bayes",
    "prev1_finish",
    "prev2_finish",
    "prev3_finish",
    "prev3_avg_finish",
    "prev3_best_finish",
    "prev5_place_rate",
    "prev1_margin_sec",
    "prev1_distance",
    "distance_diff",
    "abs_distance_diff",
    "days_since_prev",
    "layoff_starts",
    "layoff_places",
    "layoff_place_rate",
    "prev1_speed_index",
    "prev3_best_speed_index",
    "prev3_avg_speed_index",
    "best_course_time_sec",
    "best_course_speed_index",
    "prev1_last3f",
    "prev1_pci",
    "prev1_rpci",
    "prev1_popularity",
    "prev1_win_odds",
    "prev_front_runner_flag",
    "surface_change",
    # 新視点1: 継続騎乗回数（4戦連続以上含む）・騎手コンビ統計
    "jockey_change_flag",
    "ride_streak_count",
    "ride_streak_ge4_flag",
    "jockey_horse_total_rides",
    "jockey_horse_place_rate",
    # 新視点2: 未勝利戦におけるキャリア1戦（新馬帰り）の過剰人気リスク・着順vsタイム乖離
    "is_maiden_career1",
    "is_maiden_from_debut",
    "maiden_c1_prev_margin_sec",
    "maiden_c1_speed_vs_field",
    "maiden_c1_overrated_risk",
    "prev1_finish_vs_speed_gap",
    # 新視点3: 海外帰り初戦の判別（特にG1直行）
    "is_return_from_overseas",
    "is_overseas_return_to_g1",
    "days_since_overseas",
    "overseas_career_starts",
    # 調教基準タイム比較（場所 × コース × クラス別 6F〜1F、Point-in-Time）
    "train_6f_time",
    "train_4f_time",
    "train_1f_time",
    "train_6f_diff_vs_bench",
    "train_5f_diff_vs_bench",
    "train_4f_diff_vs_bench",
    "train_3f_diff_vs_bench",
    "train_2f_diff_vs_bench",
    "train_1f_diff_vs_bench",
    "train_bench_zscore",
    "train_accel_lap",
    "train_workout_count_14d",
    "train_days_before",
    "train_bench_zscore_rank_in_race",
    "train_bench_zscore_diff_from_top",
    # 騎手・調教師・血統 Point-in-Time 統計
    "jockey_pit_starts",
    "jockey_pit_win_rate",
    "jockey_pit_place_rate",
    "jockey_track_pit_starts",
    "jockey_track_pit_win_rate",
    "jockey_track_pit_place_rate",
    "trainer_pit_starts",
    "trainer_pit_win_rate",
    "trainer_pit_place_rate",
    "sire_pit_starts",
    "sire_pit_win_rate",
    "sire_pit_place_rate",
    "sire_course_pit_win_rate",
    "sire_course_pit_place_rate",
    "bms_pit_win_rate",
    "bms_pit_place_rate",
    "course_gate_pit_win_rate",
    "course_gate_pit_place_rate",
    "course_style_pit_win_rate",
    "course_style_pit_place_rate",
    # レース内相対特徴量（発走前特徴量のみから算出）
    "prev1_speed_rank_in_race",
    "prev1_speed_diff_from_top",
    "prev1_speed_z_in_race",
    "best_course_time_rank_in_race",
    "jockey_pit_win_rate_rank_in_race",
    "sire_pit_win_rate_rank_in_race",
    "career_win_rate_rank_in_race",
    "field_front_runner_count",
    "field_front_runner_ratio",
    "field_valid_speed_count",
    # 既存ロジック準拠 Point-in-Time 比較用ベースラインスコア
    "suitei_pit_base_score",
)

FEATURE_COLUMNS: tuple[str, ...] = CATEGORICAL_FEATURES + NUMERIC_FEATURES

_GOING_ADD = {"良": 0.0, "稍重": 0.7, "重": 1.5, "不良": 2.4}
_PRIOR_WIN = 0.075
_PRIOR_PLACE = 0.23

RACE_CLASS_LEVEL_MAP: dict[str, int] = {
    "新馬": 0,
    "未勝利": 1,
    "1勝": 2,
    "1勝クラス": 2,
    "2勝": 3,
    "2勝クラス": 3,
    "3勝": 4,
    "3勝クラス": 4,
    "OP": 5,
    "オープン": 5,
    "G3": 6,
    "G2": 7,
    "重賞": 7,
    "G1": 8,
}


def canonical_race_class(val: Any) -> str:
    s = str(val or "").strip()
    if s in ("新馬", "未勝利", "1勝", "2勝", "3勝", "OP", "G3", "G2", "G1", "重賞"):
        return s
    if "新馬" in s:
        return "新馬"
    if "未勝利" in s or "未出走" in s:
        return "未勝利"
    if "1勝" in s:
        return "1勝"
    if "2勝" in s:
        return "2勝"
    if "3勝" in s:
        return "3勝"
    if "G1" in s or "GⅠ" in s:
        return "G1"
    if "G2" in s or "GⅡ" in s:
        return "G2"
    if "G3" in s or "GⅢ" in s:
        return "G3"
    if "OP" in s or "オープン" in s:
        return "OP"
    return "欠損"


def speed_index_from_clock(distance: float, surface: str, going: str, finish_time_sec: float | None) -> float:
    """既存 time.ts / import_jravan.py と同一の独自スピード指数計算（欠損・異常時は NaN）。"""
    if finish_time_sec is None or not math.isfinite(finish_time_sec) or finish_time_sec <= 0 or distance <= 0:
        return float("nan")
    # 異常タイムを排除 (距離に対してあり得ない短時間・長時間)
    min_sec = distance / 20.0
    max_sec = distance / 9.5
    if finish_time_sec < min_sec or finish_time_sec > max_sec:
        return float("nan")
    if surface == "芝":
        speed = max(16.0, min(17.7, 16.95 + (1600.0 - distance) * 0.00075))
    elif surface == "ダート":
        speed = max(15.1, min(16.9, 16.05 + (1600.0 - distance) * 0.00125))
    else:
        speed = 14.0
    par = distance / speed + _GOING_ADD.get(going, 0.0)
    scale = (2000.0 / distance) * 7.0
    raw = 95.0 - (finish_time_sec - par) * scale
    return float(round(max(1.0, min(140.0, raw))))


def compute_pci(finish_time_sec: float | None, last_3f: float | None, distance: float) -> float | None:
    if (
        finish_time_sec is None
        or last_3f is None
        or not math.isfinite(finish_time_sec)
        or not math.isfinite(last_3f)
        or distance <= 600
        or last_3f <= 20.0
        or last_3f >= 60.0
        or finish_time_sec <= last_3f
    ):
        return None
    val = (((finish_time_sec - last_3f) / (distance - 600.0)) * 600.0 / last_3f) * 50.0
    if not (15.0 <= val <= 95.0):
        return None
    return round(val, 1)


def _bayes(hits: int, starts: int, prior: float, weight: float) -> float:
    return (hits + prior * weight) / (starts + weight)


def _rotation_5cat(days: float | None) -> str:
    if days is None or not math.isfinite(days):
        return "初出走・不明"
    d = int(days)
    if d <= 13:
        return "連闘"
    if d <= 20:
        return "中1週"
    if d <= 34:
        return "中2〜3週"
    if d <= 69:
        return "中4〜8週"
    return "中9週以上"


def _distance_change_5cat(diff: float | None) -> str:
    if diff is None or not math.isfinite(diff):
        return "初出走・不明"
    if diff >= 400:
        return "+400m以上"
    if diff >= 200:
        return "+200m〜+399m"
    if diff <= -400:
        return "-400m以下"
    if diff <= -200:
        return "-200m〜-399m"
    return "同距離・微差"


def _score_of(starts: int, wins: int, places: int, place_ret: float) -> float:
    if starts == 0:
        return 50.0
    win_rate = (wins / starts) * 100.0
    show_rate = (places / starts) * 100.0
    place_roi = (place_ret / (starts * 100.0)) * 100.0
    raw = 40.0 + (win_rate - 7.0) * 2.4 + (show_rate - 24.0) * 0.7 + (min(place_roi, 200.0) - 80.0) * 0.22
    raw = max(0.0, min(100.0, raw))
    conf = min(1.0, starts / 8.0)
    return max(0.0, min(100.0, 50.0 * (1.0 - conf) + raw * conf))


def _blended_score(primary: list[float], wider: list[float]) -> float:
    p_n = int(primary[0])
    w_n = int(wider[0])
    p_s = _score_of(p_n, int(primary[1]), int(primary[2]), primary[3])
    w_s = _score_of(w_n, int(wider[1]), int(wider[2]), wider[3])
    if p_n >= 6 or w_n == 0:
        return p_s
    if p_n == 0:
        return w_s
    w = p_n / 6.0
    return p_s * w + w_s * (1.0 - w)


def _add_stat(bucket: dict[Any, list[float]], key: Any, finish: int, place_odds: float) -> None:
    arr = bucket.get(key)
    if arr is None:
        arr = [0.0, 0.0, 0.0, 0.0]
        bucket[key] = arr
    arr[0] += 1.0
    if finish == 1:
        arr[1] += 1.0
    if finish <= 3:
        arr[2] += 1.0
        if place_odds > 0:
            arr[3] += place_odds * 100.0


def _norm_jockey(name: str) -> str:
    return str(name or "").replace(" ", "").replace("\u3000", "").replace("．", ".").strip()


def _build_overseas_index(
    overseas_df: pd.DataFrame | None,
) -> tuple[dict[str, list[int]], dict[str, list[int]]]:
    """blood_id / horse_name -> sorted list of overseas race date ordinals."""
    by_bid: dict[str, list[int]] = defaultdict(list)
    by_name: dict[str, list[int]] = defaultdict(list)
    if overseas_df is None or overseas_df.empty:
        return by_bid, by_name
    for row in overseas_df.itertuples(index=False):
        d = str(getattr(row, "date", "") or "")[:10]
        if len(d) != 10:
            continue
        try:
            ord_d = dt_date.fromisoformat(d).toordinal()
        except ValueError:
            continue
        bid = str(getattr(row, "blood_id", "") or "").strip()
        hname = str(getattr(row, "horse", "") or "").strip()
        if bid and bid.strip("0"):
            by_bid[bid].append(ord_d)
        if hname:
            by_name[hname].append(ord_d)
    for k in by_bid:
        by_bid[k] = sorted(set(by_bid[k]))
    for k in by_name:
        by_name[k] = sorted(set(by_name[k]))
    return by_bid, by_name


def build_feature_dataframe(
    raw: pd.DataFrame,
    workouts_df: pd.DataFrame | None = None,
    overseas_df: pd.DataFrame | None = None,
    export_benchmarks_path: Path | None = None,
    auto_load_external: bool = True,
) -> pd.DataFrame:
    """
    raw_race_entries からリークなし時系列学習用 DataFrame を構築する。
    同一日付内の全レースは「前日まで（date < current_date）」の情報のみで特徴量を計算し、
    その日の全レース処理後に履歴辞書・調教基準タイム辞書へ反映する。
    """
    df = raw.copy()
    df["id"] = df["id"].astype(str)
    df["date"] = df["date"].astype(str).str.slice(0, 10)
    if "blood_id" not in df.columns:
        df["blood_id"] = ""
    df["blood_id"] = df["blood_id"].fillna("").astype(str).str.strip()
    if "jockey_code" not in df.columns:
        df["jockey_code"] = ""
    df["jockey_code"] = df["jockey_code"].fillna("").astype(str).str.strip()

    # Auto-load workouts / overseas if full-size dataset & not explicitly provided
    if auto_load_external and len(df) >= 100:
        if workouts_df is None and WORKOUTS_PATH.exists():
            workouts_df = pd.read_parquet(WORKOUTS_PATH)
        if overseas_df is None and OVERSEAS_PATH.exists():
            overseas_df = pd.read_parquet(OVERSEAS_PATH)

    # id: YYYYMMDD-VV-RR-NN から race_key, race_no, horse_number を抽出
    parts = df["id"].str.split("-", expand=True)
    df["race_key"] = parts[0] + "-" + parts[1] + "-" + parts[2]
    df["race_no"] = pd.to_numeric(parts[2], errors="coerce").fillna(0).astype("int16")
    df["horse_number"] = pd.to_numeric(parts[3], errors="coerce").fillna(0).astype("int16")
    df["race_id"] = df["date"] + "|" + df["venue"].astype(str) + "|" + df["race_no"].astype(str)
    df["year"] = df["date"].str.slice(0, 4).astype("int16")
    df["month"] = df["date"].str.slice(5, 7).astype("int8")

    # 同一 (race_key, horse_number) の重複を安全に排除し、日付・レース・馬番順に安定ソート
    df = df.drop_duplicates(subset=["race_key", "horse_number"], keep="last")
    df = df.sort_values(["date", "race_no", "venue", "horse_number", "id"], kind="mergesort").reset_index(drop=True)

    # レース実出走頭数
    df["actual_field_size"] = df.groupby("race_key")["id"].transform("count").astype("int16")
    df["field_size"] = pd.to_numeric(df["field_size"], errors="coerce").fillna(df["actual_field_size"]).astype("int16")
    denom = (df["actual_field_size"] - 1).clip(lower=1)
    df["gate_ratio"] = ((df["horse_number"] - 1) / denom).astype("float32")

    # ターゲット・市場情報（特徴量には含めない）
    finish_num = pd.to_numeric(df["finish"], errors="coerce").fillna(99).astype("int16")
    df["target_win"] = (finish_num == 1).astype("int8")
    df["target_place"] = (finish_num <= 3).astype("int8")

    win_odds_raw = pd.to_numeric(df["win_odds"], errors="coerce")
    df["has_valid_odds"] = (win_odds_raw > 0).astype("int8")
    df["win_odds_clean"] = np.where(win_odds_raw > 0, win_odds_raw, np.nan).astype("float32")
    df["market_implied_prob_raw"] = np.where(win_odds_raw > 0, 1.0 / win_odds_raw, np.nan).astype("float32")
    pop_raw = pd.to_numeric(df["popularity"], errors="coerce")
    df["popularity_clean"] = np.where(pop_raw > 0, pop_raw, np.nan).astype("float32")

    # 発走前確定属性のクレンジング（無理な補完なし・JRA-VAN未計測ダミー値999や極端値|wd|>60を除外）
    bw = pd.to_numeric(df["body_weight"], errors="coerce")
    wd = pd.to_numeric(df["weight_diff"], errors="coerce")
    valid_wd = (bw > 0) & wd.notna() & (np.abs(wd) <= 60)
    df["body_weight"] = np.where(bw > 0, bw, np.nan).astype("float32")
    df["weight_diff"] = np.where(valid_wd, wd, np.nan).astype("float32")
    df["body_weight_diff_abs"] = np.abs(df["weight_diff"]).astype("float32")
    df["cushion"] = pd.to_numeric(df["cushion"], errors="coerce").astype("float32")

    if "impost" in df.columns:
        imp_raw = pd.to_numeric(df["impost"], errors="coerce")
        df["impost"] = np.where((imp_raw >= 40.0) & (imp_raw <= 70.0), imp_raw, np.nan).astype("float32")
    else:
        df["impost"] = np.full(len(df), np.nan, dtype="float32")

    fallback_name = df["venue"].astype(str) + df["surface"].astype(str) + df["distance"].astype(str)
    df["is_named_race"] = (df["race_name"].astype(str) != fallback_name).astype("int8")
    df["is_turf"] = (df["surface"] == "芝").astype("int8")
    df["is_dirt"] = (df["surface"] == "ダート").astype("int8")
    df["is_jump"] = (df["surface"] == "障害").astype("int8")

    # 正確なクラス正規化と数値レベル
    df["race_class"] = df["race_class"].map(canonical_race_class).astype(str)
    df["race_class_level"] = df["race_class"].map(lambda c: RACE_CLASS_LEVEL_MAP.get(c, -1)).astype("float32")
    df.loc[df["race_class_level"] < 0, "race_class_level"] = np.nan

    for col in ("loop", "course_code", "track_condition", "sex", "sire_line", "broodmare_sire_line", "farm", "center", "owner"):
        df[col] = df[col].fillna("欠損").replace("", "欠損").astype(str)

    # --- 1) レース単位の勝ち馬タイム・RPCI 事前計算（過去走の prev1_margin_sec / prev1_rpci 算出にのみ使う） ---
    ft = pd.to_numeric(df["finish_time_sec"], errors="coerce")
    dist_num = pd.to_numeric(df["distance"], errors="coerce").fillna(0)
    plausible_ft = (ft > 0) & (ft >= dist_num / 20.0) & (ft <= dist_num / 9.5)
    df["_ft_clean"] = np.where(plausible_ft, ft, np.nan)
    winner_ft_map = (
        df[finish_num == 1]
        .dropna(subset=["_ft_clean"])
        .groupby("race_key")["_ft_clean"]
        .min()
        .to_dict()
    )
    second_ft_map = (
        df[finish_num == 2]
        .dropna(subset=["_ft_clean"])
        .groupby("race_key")["_ft_clean"]
        .min()
        .to_dict()
    )
    # 勝ち馬の RPCI (finish_time_sec + last_3f から再計算して欠損を極小化)
    l3_raw = pd.to_numeric(df["last_3f"], errors="coerce")
    win_mask = (finish_num == 1) & df["_ft_clean"].notna()
    winner_rpci_map: dict[str, float] = {}
    for rk_v, ft_v, l3_v, d_v in zip(
        df.loc[win_mask, "race_key"].tolist(),
        df.loc[win_mask, "_ft_clean"].tolist(),
        l3_raw.loc[win_mask].tolist(),
        dist_num.loc[win_mask].tolist(),
    ):
        if rk_v in winner_rpci_map:
            continue
        rp = compute_pci(float(ft_v), float(l3_v) if pd.notna(l3_v) else None, float(d_v))
        if rp is not None:
            winner_rpci_map[rk_v] = rp

    # --- 1.5) 調教・海外遠征インデックス構築 ---
    workout_index = build_workout_index(workouts_df) if workouts_df is not None and not workouts_df.empty else {}
    ov_by_bid, ov_by_name = _build_overseas_index(overseas_df)
    # horse_name -> blood_id fallback map (strictly filled as horses appear chronologically, or known from raw)
    known_horse_to_bid: dict[str, str] = {}

    # --- 2) 時系列 Point-in-Time 特徴量構築（日付単位で厳密更新） ---
    n = len(df)
    dates_arr = df["date"].to_numpy()
    date_objs = [dt_date.fromisoformat(d) for d in dates_arr]
    date_ords = [d.toordinal() for d in date_objs]
    horses_arr = df["horse"].astype(str).to_numpy()
    bids_arr = df["blood_id"].astype(str).to_numpy()
    jockeys_arr = df["jockey"].astype(str).to_numpy()
    jockey_norm_arr = [_norm_jockey(j) for j in jockeys_arr]
    jcodes_arr = df["jockey_code"].astype(str).to_numpy()
    trainers_arr = df["trainer"].astype(str).to_numpy()
    sires_arr = df["sire"].astype(str).to_numpy()
    bms_arr = df["broodmare_sire"].astype(str).to_numpy()
    venues_arr = df["venue"].astype(str).to_numpy()
    surfaces_arr = df["surface"].astype(str).to_numpy()
    distances_arr = dist_num.astype("int32").to_numpy()
    goings_arr = df["track_condition"].astype(str).to_numpy()
    classes_arr = df["race_class"].astype(str).to_numpy()
    class_lvl_arr = df["race_class_level"].to_numpy()
    gates_arr = pd.to_numeric(df["gate"], errors="coerce").fillna(0).astype("int8").to_numpy()
    impost_arr = df["impost"].to_numpy()
    styles_post_arr = df["running_style"].fillna("").astype(str).to_numpy()
    last3f_post_arr = l3_raw.to_numpy()
    pci_post_arr = pd.to_numeric(df["pci"], errors="coerce").to_numpy()
    rpci_post_arr = pd.to_numeric(df["rpci"], errors="coerce").to_numpy()
    spidx_post_arr = pd.to_numeric(df["speed_index"], errors="coerce").to_numpy()
    margin_code_arr = (
        pd.to_numeric(df["margin_code_sec"], errors="coerce").to_numpy()
        if "margin_code_sec" in df.columns
        else np.full(n, np.nan, dtype="float32")
    )
    ft_arr = df["_ft_clean"].to_numpy()
    pop_clean_arr = df["popularity_clean"].to_numpy()
    odds_clean_arr = df["win_odds_clean"].to_numpy()
    finish_arr = finish_num.to_numpy()
    place_odds_arr = pd.to_numeric(df["place_odds"], errors="coerce").fillna(0.0).to_numpy()
    race_keys_arr = df["race_key"].to_numpy()

    nan_f = lambda: np.full(n, np.nan, dtype="float32")
    zero_i = lambda: np.zeros(n, dtype="int32")
    zero_i8 = lambda: np.zeros(n, dtype="int8")

    # 出力配列
    class_change = nan_f()
    is_class_upgrade = zero_i8()
    impost_diff_from_prev = nan_f()

    career_starts = zero_i()
    career_wins = zero_i()
    career_places = zero_i()
    career_win_rate_bayes = nan_f()
    career_place_rate_bayes = nan_f()

    prev1_finish = nan_f()
    prev2_finish = nan_f()
    prev3_finish = nan_f()
    prev3_avg_finish = nan_f()
    prev3_best_finish = nan_f()
    prev5_place_rate = nan_f()
    prev1_margin_sec = nan_f()
    prev1_distance = nan_f()
    distance_diff = nan_f()
    abs_distance_diff = nan_f()
    days_since_prev = nan_f()
    layoff_starts = zero_i()
    layoff_places = zero_i()
    layoff_place_rate = nan_f()
    prev1_speed_index = nan_f()
    prev3_best_speed_index = nan_f()
    prev3_avg_speed_index = nan_f()
    best_course_time_sec = nan_f()
    best_course_speed_index = nan_f()
    prev1_last3f = nan_f()
    prev1_pci = nan_f()
    prev1_rpci = nan_f()
    prev1_popularity = nan_f()
    prev1_win_odds = nan_f()
    prev_front_runner_flag = nan_f()
    surface_change = zero_i8()

    # 新視点1: 継続騎乗
    jockey_change_flag = nan_f()
    ride_streak_count = zero_i()
    ride_streak_ge4_flag = zero_i8()
    jockey_horse_total_rides = zero_i()
    jockey_horse_place_rate = nan_f()

    # 新視点2: 未勝利1戦馬
    is_maiden_career1 = zero_i8()
    is_maiden_from_debut = zero_i8()
    maiden_c1_prev_margin_sec = nan_f()

    # 新視点3: 海外帰り初戦
    is_return_from_overseas = zero_i8()
    is_overseas_return_to_g1 = zero_i8()
    days_since_overseas = nan_f()
    overseas_career_starts = zero_i()

    # 調教基準タイム比較
    train_course_type_out = ["欠損"] * n
    train_6f_time = nan_f()
    train_4f_time = nan_f()
    train_1f_time = nan_f()
    train_6f_diff_vs_bench = nan_f()
    train_5f_diff_vs_bench = nan_f()
    train_4f_diff_vs_bench = nan_f()
    train_3f_diff_vs_bench = nan_f()
    train_2f_diff_vs_bench = nan_f()
    train_1f_diff_vs_bench = nan_f()
    train_bench_zscore = nan_f()
    train_accel_lap = nan_f()
    train_workout_count_14d = zero_i()
    train_days_before = nan_f()

    # 既存PIT統計
    jockey_pit_starts = zero_i()
    jockey_pit_win_rate = nan_f()
    jockey_pit_place_rate = nan_f()
    jockey_track_pit_starts = zero_i()
    jockey_track_pit_win_rate = nan_f()
    jockey_track_pit_place_rate = nan_f()
    trainer_pit_starts = zero_i()
    trainer_pit_win_rate = nan_f()
    trainer_pit_place_rate = nan_f()
    sire_pit_starts = zero_i()
    sire_pit_win_rate = nan_f()
    sire_pit_place_rate = nan_f()
    sire_course_pit_win_rate = nan_f()
    sire_course_pit_place_rate = nan_f()
    bms_pit_win_rate = nan_f()
    bms_pit_place_rate = nan_f()
    course_gate_pit_win_rate = nan_f()
    course_gate_pit_place_rate = nan_f()
    course_style_pit_win_rate = nan_f()
    course_style_pit_place_rate = nan_f()
    suitei_pit_base_score = nan_f()

    prev1_date_out = [""] * n
    prev1_style_out = ["欠損"] * n
    rotation_5cat_out = ["初出走・不明"] * n
    dist_change_5cat_out = ["初出走・不明"] * n

    # 履歴ストア（厳密に前日以前 date < current_date のみ蓄積）
    horse_hist: dict[str, list[dict[str, Any]]] = defaultdict(list)
    horse_best_course: dict[tuple[str, str, str, int], tuple[float, float]] = {}
    jockey_horse_stats: dict[tuple[str, str], list[int]] = {}
    train_bench = OnlineTrainingBenchmarks()

    jockey_stats: dict[str, list[float]] = {}
    jockey_track_stats: dict[tuple[str, str, str], list[float]] = {}
    trainer_stats: dict[str, list[float]] = {}
    sire_stats: dict[str, list[float]] = {}
    sire_course_stats: dict[tuple[str, str, str, int], list[float]] = {}
    bms_stats: dict[str, list[float]] = {}
    course_gate_stats: dict[tuple[str, str, str, int, int], list[float]] = {}
    track_gate_stats: dict[tuple[str, str, int], list[float]] = {}
    course_style_stats: dict[tuple[str, str, str, int, str], list[float]] = {}
    track_style_stats: dict[tuple[str, str, str], list[float]] = {}
    interval_stats: dict[str, list[float]] = {}
    route_stats: dict[str, list[float]] = {}
    streak_stats: dict[int, list[float]] = {}
    prev_bucket_stats: dict[str, list[float]] = {}

    _EMPTY = [0.0, 0.0, 0.0, 0.0]

    idx = 0
    while idx < n:
        cur_date = dates_arr[idx]
        cur_date_obj = date_objs[idx]
        cur_ord = date_ords[idx]
        day_end = idx
        while day_end < n and dates_arr[day_end] == cur_date:
            day_end += 1

        day_records_to_commit: list[tuple[int, dict[str, Any], dict[str, Any] | None]] = []
        for i in range(idx, day_end):
            horse = horses_arr[i]
            bid = bids_arr[i] or known_horse_to_bid.get(horse, "")
            horse_key = horse  # horse name is consistent across raw & upcoming_races
            jockey = jockeys_arr[i]
            j_norm = jockey_norm_arr[i]
            j_id = jcodes_arr[i] if jcodes_arr[i] and jcodes_arr[i].strip("0") else j_norm
            trainer = trainers_arr[i]
            sire = sires_arr[i]
            bms = bms_arr[i]
            venue = venues_arr[i]
            surface = surfaces_arr[i]
            dist = int(distances_arr[i])
            gate = int(gates_arr[i])
            r_class = classes_arr[i]
            c_lvl = float(class_lvl_arr[i]) if math.isfinite(class_lvl_arr[i]) else None
            imp_val = float(impost_arr[i]) if math.isfinite(impost_arr[i]) else None

            # --- 海外遠征履歴（date < cur_date のみ） ---
            ov_ords = ov_by_bid.get(bid) if bid else None
            if not ov_ords:
                ov_ords = ov_by_name.get(horse)
            prior_ov_ords = [o for o in ov_ords if o < cur_ord] if ov_ords else []
            ov_cnt = len(prior_ov_ords)
            overseas_career_starts[i] = ov_cnt
            latest_ov_ord = prior_ov_ords[-1] if prior_ov_ords else None

            hist = horse_hist.get(horse_key)
            if hist:
                c_starts = len(hist)
                c_wins = sum(1 for h in hist if h["finish"] == 1)
                c_places = sum(1 for h in hist if h["finish"] <= 3)
                career_starts[i] = c_starts
                career_wins[i] = c_wins
                career_places[i] = c_places
                career_win_rate_bayes[i] = _bayes(c_wins, c_starts, _PRIOR_WIN, 5.0)
                career_place_rate_bayes[i] = _bayes(c_places, c_starts, _PRIOR_PLACE, 5.0)

                p1 = hist[-1]
                prev1_date_out[i] = p1["date"]
                prev1_finish[i] = p1["finish"]
                if c_starts >= 2:
                    prev2_finish[i] = hist[-2]["finish"]
                if c_starts >= 3:
                    prev3_finish[i] = hist[-3]["finish"]

                recent3 = [h["finish"] for h in hist[-3:]]
                prev3_avg_finish[i] = sum(recent3) / len(recent3)
                prev3_best_finish[i] = min(recent3)
                recent5 = hist[-5:]
                prev5_place_rate[i] = sum(1 for h in recent5 if h["finish"] <= 3) / len(recent5)

                if p1["margin_sec"] is not None:
                    prev1_margin_sec[i] = p1["margin_sec"]
                prev1_distance[i] = p1["distance"]
                d_diff = float(dist - p1["distance"])
                distance_diff[i] = d_diff
                abs_distance_diff[i] = abs(d_diff)
                dist_cat = _distance_change_5cat(d_diff)
                dist_change_5cat_out[i] = dist_cat

                # クラス昇降・斤量増減
                if c_lvl is not None and p1["class_lvl"] is not None:
                    cc = c_lvl - p1["class_lvl"]
                    class_change[i] = cc
                    is_class_upgrade[i] = 1 if cc > 0 else 0
                if imp_val is not None and p1["impost"] is not None:
                    impost_diff_from_prev[i] = imp_val - p1["impost"]

                # 海外帰り初戦チェック (最後のJRA出走より後に海外出走があるか)
                if latest_ov_ord is not None and latest_ov_ord > p1["date_ord"]:
                    is_return_from_overseas[i] = 1
                    if r_class == "G1":
                        is_overseas_return_to_g1[i] = 1
                    ov_gap = float(cur_ord - latest_ov_ord)
                    days_since_overseas[i] = ov_gap
                    days = ov_gap
                else:
                    days = float(cur_ord - p1["date_ord"])

                days_since_prev[i] = days
                rot_cat = _rotation_5cat(days)
                rotation_5cat_out[i] = rot_cat

                l_hist = [h for h in hist if h["days"] is not None and h["days"] >= 35]
                layoff_starts[i] = len(l_hist)
                layoff_places[i] = sum(1 for h in l_hist if h["finish"] <= 3)
                if l_hist:
                    layoff_place_rate[i] = layoff_places[i] / len(l_hist)

                if math.isfinite(p1["speed_index"]):
                    prev1_speed_index[i] = p1["speed_index"]
                sp3 = [h["speed_index"] for h in hist[-3:] if math.isfinite(h["speed_index"])]
                if sp3:
                    prev3_best_speed_index[i] = max(sp3)
                    prev3_avg_speed_index[i] = sum(sp3) / len(sp3)

                if p1["last3f"] is not None:
                    prev1_last3f[i] = p1["last3f"]
                if p1["pci"] is not None:
                    prev1_pci[i] = p1["pci"]
                if p1["rpci"] is not None:
                    prev1_rpci[i] = p1["rpci"]
                if p1["style"]:
                    prev1_style_out[i] = p1["style"]
                    prev_front_runner_flag[i] = 1.0 if p1["style"] in ("逃げ", "先行") else 0.0
                if p1["popularity"] is not None:
                    prev1_popularity[i] = p1["popularity"]
                if p1["win_odds"] is not None:
                    prev1_win_odds[i] = p1["win_odds"]
                surface_change[i] = 1 if p1["surface"] != surface else 0

                # 新視点1: 継続騎乗回数（同一騎手が何戦連続で騎乗しているか）
                same_as_prev = (p1["j_id"] == j_id) or (p1["j_norm"] == j_norm and bool(j_norm))
                jc = 0.0 if same_as_prev else 1.0
                jockey_change_flag[i] = jc
                if jc == 1.0:
                    streak = 1
                else:
                    same = 0
                    for h in reversed(hist):
                        if not ((h["j_id"] == j_id) or (h["j_norm"] == j_norm and bool(j_norm))):
                            break
                        same += 1
                    streak = same + 1
                ride_streak_count[i] = streak
                ride_streak_ge4_flag[i] = 1 if streak >= 4 else 0

                # 新視点2: 未勝利戦におけるキャリア1戦（新馬帰り）
                if r_class == "未勝利" and c_starts == 1:
                    is_maiden_career1[i] = 1
                    if p1["race_class"] == "新馬":
                        is_maiden_from_debut[i] = 1
                    if p1["margin_sec"] is not None:
                        maiden_c1_prev_margin_sec[i] = p1["margin_sec"]
            else:
                career_win_rate_bayes[i] = _PRIOR_WIN
                career_place_rate_bayes[i] = _PRIOR_PLACE
                dist_cat = "初出走・不明"
                rot_cat = "初出走・不明"
                ride_streak_count[i] = 1
                if latest_ov_ord is not None:
                    is_return_from_overseas[i] = 1
                    if r_class == "G1":
                        is_overseas_return_to_g1[i] = 1
                    ov_gap = float(cur_ord - latest_ov_ord)
                    days_since_overseas[i] = ov_gap
                    days_since_prev[i] = ov_gap
                    rot_cat = _rotation_5cat(ov_gap)
                    rotation_5cat_out[i] = rot_cat

            # 騎手×馬の通算コンビ成績 (PIT)
            jh_stat = jockey_horse_stats.get((j_norm, horse_key))
            if jh_stat:
                jockey_horse_total_rides[i] = jh_stat[0]
                jockey_horse_place_rate[i] = jh_stat[1] / jh_stat[0]

            # --- 調教基準タイム比較（date < cur_date の最終追切 & PIT基準タイム） ---
            final_wo: dict[str, Any] | None = None
            if bid and workout_index:
                wo_list = workout_index.get(bid)
                if wo_list:
                    final_wo, cnt14, d_bef = select_final_workout(wo_list, cur_ord)
                    train_workout_count_14d[i] = cnt14
                    if final_wo is not None:
                        train_course_type_out[i] = f"{final_wo['location']}_{final_wo['course']}"
                        if final_wo["t6f"] is not None:
                            train_6f_time[i] = final_wo["t6f"]
                        if final_wo["t4f"] is not None:
                            train_4f_time[i] = final_wo["t4f"]
                        if final_wo["t1f"] is not None:
                            train_1f_time[i] = final_wo["t1f"]
                        if d_bef is not None:
                            train_days_before[i] = float(d_bef)
                        comp = train_bench.compare(final_wo, r_class)
                        train_6f_diff_vs_bench[i] = comp["t6f_diff"]
                        train_5f_diff_vs_bench[i] = comp["t5f_diff"]
                        train_4f_diff_vs_bench[i] = comp["t4f_diff"]
                        train_3f_diff_vs_bench[i] = comp["t3f_diff"]
                        train_2f_diff_vs_bench[i] = comp["t2f_diff"]
                        train_1f_diff_vs_bench[i] = comp["t1f_diff"]
                        train_bench_zscore[i] = comp["zscore"]
                        train_accel_lap[i] = comp["accel_lap"]

            best_c = horse_best_course.get((horse_key, venue, surface, dist))
            if best_c is not None:
                best_course_time_sec[i] = best_c[0]
                best_course_speed_index[i] = best_c[1]

            # Point-in-Time 騎手・調教師・種牡馬・母父・コース統計
            js = jockey_stats.get(jockey, _EMPTY)
            j_n = int(js[0])
            jockey_pit_starts[i] = j_n
            jockey_pit_win_rate[i] = _bayes(int(js[1]), j_n, _PRIOR_WIN, 20.0)
            jockey_pit_place_rate[i] = _bayes(int(js[2]), j_n, _PRIOR_PLACE, 20.0)

            jts = jockey_track_stats.get((jockey, venue, surface), _EMPTY)
            jt_n = int(jts[0])
            jockey_track_pit_starts[i] = jt_n
            jockey_track_pit_win_rate[i] = _bayes(int(jts[1]), jt_n, jockey_pit_win_rate[i], 10.0)
            jockey_track_pit_place_rate[i] = _bayes(int(jts[2]), jt_n, jockey_pit_place_rate[i], 10.0)

            ts = trainer_stats.get(trainer, _EMPTY)
            t_n = int(ts[0])
            trainer_pit_starts[i] = t_n
            trainer_pit_win_rate[i] = _bayes(int(ts[1]), t_n, _PRIOR_WIN, 20.0)
            trainer_pit_place_rate[i] = _bayes(int(ts[2]), t_n, _PRIOR_PLACE, 20.0)

            ss = sire_stats.get(sire, _EMPTY)
            s_n = int(ss[0])
            sire_pit_starts[i] = s_n
            sire_pit_win_rate[i] = _bayes(int(ss[1]), s_n, _PRIOR_WIN, 25.0)
            sire_pit_place_rate[i] = _bayes(int(ss[2]), s_n, _PRIOR_PLACE, 25.0)

            scs = sire_course_stats.get((sire, venue, surface, dist), _EMPTY)
            sc_n = int(scs[0])
            sire_course_pit_win_rate[i] = _bayes(int(scs[1]), sc_n, sire_pit_win_rate[i], 10.0)
            sire_course_pit_place_rate[i] = _bayes(int(scs[2]), sc_n, sire_pit_place_rate[i], 10.0)

            bs = bms_stats.get(bms, _EMPTY)
            b_n = int(bs[0])
            bms_pit_win_rate[i] = _bayes(int(bs[1]), b_n, _PRIOR_WIN, 25.0)
            bms_pit_place_rate[i] = _bayes(int(bs[2]), b_n, _PRIOR_PLACE, 25.0)

            cgs = course_gate_stats.get((venue, surface, dist, gate), _EMPTY)
            tgs = track_gate_stats.get((venue, surface, gate), _EMPTY)
            course_gate_pit_win_rate[i] = _bayes(int(cgs[1]), int(cgs[0]), _PRIOR_WIN, 15.0)
            course_gate_pit_place_rate[i] = _bayes(int(cgs[2]), int(cgs[0]), _PRIOR_PLACE, 15.0)

            p_style = prev1_style_out[i]
            css = course_style_stats.get((venue, surface, dist, p_style), _EMPTY) if p_style != "欠損" else _EMPTY
            tss = track_style_stats.get((venue, surface, p_style), _EMPTY) if p_style != "欠損" else _EMPTY
            course_style_pit_win_rate[i] = _bayes(int(css[1]), int(css[0]), _PRIOR_WIN, 15.0)
            course_style_pit_place_rate[i] = _bayes(int(css[2]), int(css[0]), _PRIOR_PLACE, 15.0)

            # 既存 card.ts 準拠の Point-in-Time ベースラインスコア
            blood_s = _blended_score(scs, ss)
            rider_s = _blended_score(jts, js)
            streak_bucket = min(4, int(ride_streak_count[i]))
            st_arr = streak_stats.get(streak_bucket, _EMPTY)
            st_s = _score_of(int(st_arr[0]), int(st_arr[1]), int(st_arr[2]), st_arr[3])
            rider_total = rider_s * 0.7 + st_s * 0.3
            gate_s = _blended_score(cgs, tgs)
            style_s = _blended_score(css, tss)
            course_total = (gate_s + style_s) * 0.5

            if not hist:
                prev_s = 48.0
            else:
                pf = hist[-1]["finish"]
                pb = "1" if pf == 1 else "23" if pf <= 3 else "45" if pf <= 5 else "6"
                pbs = prev_bucket_stats.get(pb, _EMPTY)
                prev_s = _score_of(int(pbs[0]), int(pbs[1]), int(pbs[2]), pbs[3])
            ivs = interval_stats.get(rot_cat, _EMPTY)
            rts = route_stats.get(dist_cat, _EMPTY)
            sp_s = _score_of(int(ivs[0]), int(ivs[1]), int(ivs[2]), ivs[3])
            rt_s = _score_of(int(rts[0]), int(rts[1]), int(rts[2]), rts[3])
            rot_total = (prev_s + sp_s + rt_s) / 3.0
            suitei_pit_base_score[i] = round(blood_s * 0.30 + rider_total * 0.25 + course_total * 0.25 + rot_total * 0.20, 2)

            # 当日結果（バッチ終了後に履歴へコミット）
            fin = int(finish_arr[i])
            ft_val = float(ft_arr[i]) if math.isfinite(ft_arr[i]) else None
            going = goings_arr[i]
            sp_val = (
                float(spidx_post_arr[i])
                if math.isfinite(spidx_post_arr[i]) and 1 < spidx_post_arr[i] <= 120
                else speed_index_from_clock(dist, surface, going, ft_val)
            )
            l3_val = float(last3f_post_arr[i]) if math.isfinite(last3f_post_arr[i]) and 20.0 <= last3f_post_arr[i] <= 60.0 else None
            pci_val = (
                float(pci_post_arr[i])
                if math.isfinite(pci_post_arr[i]) and 15.0 <= pci_post_arr[i] <= 95.0
                else compute_pci(ft_val, l3_val, dist)
            )
            rk = race_keys_arr[i]
            rpci_val = (
                float(rpci_post_arr[i])
                if math.isfinite(rpci_post_arr[i]) and 15.0 <= rpci_post_arr[i] <= 95.0
                else winner_rpci_map.get(rk)
            )

            margin: float | None = None
            if ft_val is not None:
                if fin == 1:
                    s_ft = second_ft_map.get(rk)
                    if s_ft is not None:
                        margin = round(max(0.0, s_ft - ft_val), 1)
                else:
                    w_ft = winner_ft_map.get(rk)
                    if w_ft is not None:
                        margin = round(max(0.0, ft_val - w_ft), 1)
            if margin is None and math.isfinite(margin_code_arr[i]):
                margin = round(max(0.0, float(margin_code_arr[i])), 1)

            rec = {
                "date": cur_date,
                "date_obj": cur_date_obj,
                "date_ord": cur_ord,
                "blood_id": bid,
                "venue": venue,
                "surface": surface,
                "distance": dist,
                "going": going,
                "race_class": r_class,
                "class_lvl": c_lvl,
                "impost": imp_val,
                "jockey": jockey,
                "j_norm": j_norm,
                "j_id": j_id,
                "trainer": trainer,
                "sire": sire,
                "bms": bms,
                "gate": gate,
                "finish": fin,
                "place_odds": float(place_odds_arr[i]),
                "ft": ft_val,
                "speed_index": sp_val,
                "margin_sec": margin,
                "last3f": l3_val,
                "pci": pci_val,
                "rpci": rpci_val,
                "style": styles_post_arr[i] if styles_post_arr[i] in ("逃げ", "先行", "差し", "追込") else "",
                "popularity": float(pop_clean_arr[i]) if math.isfinite(pop_clean_arr[i]) else None,
                "win_odds": float(odds_clean_arr[i]) if math.isfinite(odds_clean_arr[i]) else None,
                "days": float(days_since_prev[i]) if math.isfinite(days_since_prev[i]) else None,
                "rot_cat": rot_cat,
                "dist_cat": dist_cat,
                "streak_bucket": streak_bucket,
                "prev_style": p_style,
                "prev_fin": int(prev1_finish[i]) if math.isfinite(prev1_finish[i]) else None,
            }
            day_records_to_commit.append((i, rec, final_wo))

        # (B) 同日の全レース終了後に初めて履歴辞書・調教基準辞書へコミット（同日リークゼロ）
        for _i, rec, wo in day_records_to_commit:
            fin = rec["finish"]
            po = rec["place_odds"]
            h_name = horses_arr[_i]
            if rec["blood_id"] and h_name:
                known_horse_to_bid[h_name] = rec["blood_id"]
            if wo is not None:
                train_bench.update(wo, rec["race_class"])

            # 推論用の仮想行 (finish >= 99) は確定履歴へコミットしない
            if fin >= 90:
                continue

            horse_hist[h_name].append(rec)
            jh_key = (rec["j_norm"], h_name)
            jh_arr = jockey_horse_stats.get(jh_key)
            if jh_arr is None:
                jockey_horse_stats[jh_key] = [1, 1 if fin <= 3 else 0]
            else:
                jh_arr[0] += 1
                if fin <= 3:
                    jh_arr[1] += 1

            if rec["ft"] is not None and math.isfinite(rec["speed_index"]):
                ck = (h_name, rec["venue"], rec["surface"], rec["distance"])
                cur_best = horse_best_course.get(ck)
                if cur_best is None or rec["ft"] < cur_best[0]:
                    horse_best_course[ck] = (rec["ft"], rec["speed_index"])

            _add_stat(jockey_stats, rec["jockey"], fin, po)
            _add_stat(jockey_track_stats, (rec["jockey"], rec["venue"], rec["surface"]), fin, po)
            _add_stat(trainer_stats, rec["trainer"], fin, po)
            _add_stat(sire_stats, rec["sire"], fin, po)
            _add_stat(sire_course_stats, (rec["sire"], rec["venue"], rec["surface"], rec["distance"]), fin, po)
            _add_stat(bms_stats, rec["bms"], fin, po)
            _add_stat(course_gate_stats, (rec["venue"], rec["surface"], rec["distance"], rec["gate"]), fin, po)
            _add_stat(track_gate_stats, (rec["venue"], rec["surface"], rec["gate"]), fin, po)
            if rec["prev_style"] != "欠損":
                _add_stat(course_style_stats, (rec["venue"], rec["surface"], rec["distance"], rec["prev_style"]), fin, po)
                _add_stat(track_style_stats, (rec["venue"], rec["surface"], rec["prev_style"]), fin, po)
            _add_stat(interval_stats, rec["rot_cat"], fin, po)
            _add_stat(route_stats, rec["dist_cat"], fin, po)
            _add_stat(streak_stats, rec["streak_bucket"], fin, po)
            if rec["prev_fin"] is not None:
                pf = rec["prev_fin"]
                pb = "1" if pf == 1 else "23" if pf <= 3 else "45" if pf <= 5 else "6"
                _add_stat(prev_bucket_stats, pb, fin, po)

        idx = day_end

    if export_benchmarks_path is not None:
        export_benchmarks_path.parent.mkdir(parents=True, exist_ok=True)
        export_benchmarks_path.write_text(
            json.dumps(train_bench.export_table(), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    # DataFrame へ一括格納（断片化防止・高速化）
    new_cols_df = pd.DataFrame(
        {
            "prev1_date": prev1_date_out,
            "prev1_running_style": prev1_style_out,
            "rotation_5cat": rotation_5cat_out,
            "distance_change_5cat": dist_change_5cat_out,
            "train_course_type": train_course_type_out,
            "class_change": class_change,
            "is_class_upgrade": is_class_upgrade,
            "impost_diff_from_prev": impost_diff_from_prev,
            "career_starts": career_starts,
            "career_wins": career_wins,
            "career_places": career_places,
            "career_win_rate_bayes": career_win_rate_bayes,
            "career_place_rate_bayes": career_place_rate_bayes,
            "prev1_finish": prev1_finish,
            "prev2_finish": prev2_finish,
            "prev3_finish": prev3_finish,
            "prev3_avg_finish": prev3_avg_finish,
            "prev3_best_finish": prev3_best_finish,
            "prev5_place_rate": prev5_place_rate,
            "prev1_margin_sec": prev1_margin_sec,
            "prev1_distance": prev1_distance,
            "distance_diff": distance_diff,
            "abs_distance_diff": abs_distance_diff,
            "days_since_prev": days_since_prev,
            "layoff_starts": layoff_starts,
            "layoff_places": layoff_places,
            "layoff_place_rate": layoff_place_rate,
            "prev1_speed_index": prev1_speed_index,
            "prev3_best_speed_index": prev3_best_speed_index,
            "prev3_avg_speed_index": prev3_avg_speed_index,
            "best_course_time_sec": best_course_time_sec,
            "best_course_speed_index": best_course_speed_index,
            "prev1_last3f": prev1_last3f,
            "prev1_pci": prev1_pci,
            "prev1_rpci": prev1_rpci,
            "prev1_popularity": prev1_popularity,
            "prev1_win_odds": prev1_win_odds,
            "prev_front_runner_flag": prev_front_runner_flag,
            "surface_change": surface_change,
            "jockey_change_flag": jockey_change_flag,
            "ride_streak_count": ride_streak_count,
            "ride_streak_ge4_flag": ride_streak_ge4_flag,
            "jockey_horse_total_rides": jockey_horse_total_rides,
            "jockey_horse_place_rate": jockey_horse_place_rate,
            "is_maiden_career1": is_maiden_career1,
            "is_maiden_from_debut": is_maiden_from_debut,
            "maiden_c1_prev_margin_sec": maiden_c1_prev_margin_sec,
            "is_return_from_overseas": is_return_from_overseas,
            "is_overseas_return_to_g1": is_overseas_return_to_g1,
            "days_since_overseas": days_since_overseas,
            "overseas_career_starts": overseas_career_starts,
            "train_6f_time": train_6f_time,
            "train_4f_time": train_4f_time,
            "train_1f_time": train_1f_time,
            "train_6f_diff_vs_bench": train_6f_diff_vs_bench,
            "train_5f_diff_vs_bench": train_5f_diff_vs_bench,
            "train_4f_diff_vs_bench": train_4f_diff_vs_bench,
            "train_3f_diff_vs_bench": train_3f_diff_vs_bench,
            "train_2f_diff_vs_bench": train_2f_diff_vs_bench,
            "train_1f_diff_vs_bench": train_1f_diff_vs_bench,
            "train_bench_zscore": train_bench_zscore,
            "train_accel_lap": train_accel_lap,
            "train_workout_count_14d": train_workout_count_14d,
            "train_days_before": train_days_before,
            "jockey_pit_starts": jockey_pit_starts,
            "jockey_pit_win_rate": jockey_pit_win_rate,
            "jockey_pit_place_rate": jockey_pit_place_rate,
            "jockey_track_pit_starts": jockey_track_pit_starts,
            "jockey_track_pit_win_rate": jockey_track_pit_win_rate,
            "jockey_track_pit_place_rate": jockey_track_pit_place_rate,
            "trainer_pit_starts": trainer_pit_starts,
            "trainer_pit_win_rate": trainer_pit_win_rate,
            "trainer_pit_place_rate": trainer_pit_place_rate,
            "sire_pit_starts": sire_pit_starts,
            "sire_pit_win_rate": sire_pit_win_rate,
            "sire_pit_place_rate": sire_pit_place_rate,
            "sire_course_pit_win_rate": sire_course_pit_win_rate,
            "sire_course_pit_place_rate": sire_course_pit_place_rate,
            "bms_pit_win_rate": bms_pit_win_rate,
            "bms_pit_place_rate": bms_pit_place_rate,
            "course_gate_pit_win_rate": course_gate_pit_win_rate,
            "course_gate_pit_place_rate": course_gate_pit_place_rate,
            "course_style_pit_win_rate": course_style_pit_win_rate,
            "course_style_pit_place_rate": course_style_pit_place_rate,
            "suitei_pit_base_score": suitei_pit_base_score,
        },
        index=df.index,
    )
    df = pd.concat([df.drop(columns=[c for c in new_cols_df.columns if c in df.columns], errors="ignore"), new_cols_df], axis=1)

    # --- 3) レース内相対特徴量（発走前特徴量のみから算出） ---
    grp = df.groupby("race_key", sort=False)
    race_mean_impost = grp["impost"].transform("mean")
    prev1_speed_rank = grp["prev1_speed_index"].rank(ascending=False, method="min").astype("float32")
    prev1_fin_rank = grp["prev1_finish"].rank(ascending=True, method="min")
    top_speed = grp["prev1_speed_index"].transform("max")
    mean_speed = grp["prev1_speed_index"].transform("mean")
    median_speed = grp["prev1_speed_index"].transform("median")
    std_speed = grp["prev1_speed_index"].transform("std").replace(0, np.nan)
    sp_vs_med = df["prev1_speed_index"] - median_speed
    m_c1 = df["is_maiden_career1"] == 1
    fin_appeal = np.clip(6.0 - df["prev1_finish"].fillna(10.0), 0.0, 5.0)
    slow_penalty = np.clip(-sp_vs_med.fillna(0.0), 0.0, 30.0) / 5.0
    margin_penalty = np.clip(df["prev1_margin_sec"].fillna(0.0) - 0.2, 0.0, 3.0) * 2.0
    top_tr = grp["train_bench_zscore"].transform("max")
    ff_count = grp["prev_front_runner_flag"].transform("sum").astype("float32")

    rel_cols_df = pd.DataFrame(
        {
            "impost_diff_from_race_mean": (df["impost"] - race_mean_impost).astype("float32"),
            "prev1_speed_rank_in_race": prev1_speed_rank,
            "prev1_finish_vs_speed_gap": (prev1_speed_rank - prev1_fin_rank).astype("float32"),
            "prev1_speed_diff_from_top": (top_speed - df["prev1_speed_index"]).astype("float32"),
            "prev1_speed_z_in_race": ((df["prev1_speed_index"] - mean_speed) / std_speed).astype("float32"),
            "maiden_c1_speed_vs_field": np.where(m_c1, sp_vs_med, np.nan).astype("float32"),
            "maiden_c1_overrated_risk": np.where(m_c1, fin_appeal * (slow_penalty + margin_penalty), 0.0).astype("float32"),
            "train_bench_zscore_rank_in_race": grp["train_bench_zscore"].rank(ascending=False, method="min").astype("float32"),
            "train_bench_zscore_diff_from_top": (top_tr - df["train_bench_zscore"]).astype("float32"),
            "best_course_time_rank_in_race": grp["best_course_time_sec"].rank(ascending=True, method="min").astype("float32"),
            "jockey_pit_win_rate_rank_in_race": grp["jockey_pit_win_rate"].rank(ascending=False, method="min").astype("float32"),
            "sire_pit_win_rate_rank_in_race": grp["sire_pit_win_rate"].rank(ascending=False, method="min").astype("float32"),
            "career_win_rate_rank_in_race": grp["career_win_rate_bayes"].rank(ascending=False, method="min").astype("float32"),
            "field_front_runner_count": ff_count,
            "field_front_runner_ratio": (ff_count / df["actual_field_size"].clip(lower=1)).astype("float32"),
            "field_valid_speed_count": grp["prev1_speed_index"].transform("count").astype("int16"),
        },
        index=df.index,
    )
    df = pd.concat([df, rel_cols_df], axis=1)

    # クリーンな出力列順（メタ・ターゲット・市場・特徴量＋事後評価用列）
    keep_cols = list(
        dict.fromkeys(
            list(META_COLUMNS)
            + list(TARGET_COLUMNS)
            + list(MARKET_COLUMNS)
            + list(POST_RACE_LEAK_COLUMNS)
            + list(FEATURE_COLUMNS)
        )
    )
    return df[keep_cols]
