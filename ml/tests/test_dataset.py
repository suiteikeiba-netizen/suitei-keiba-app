from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from features import (
    FEATURE_COLUMNS,
    MARKET_COLUMNS,
    POST_RACE_LEAK_COLUMNS,
    TARGET_COLUMNS,
    _distance_change_5cat,
    _rotation_5cat,
    build_feature_dataframe,
)


def _sample_raw() -> pd.DataFrame:
    rows = [
        # Day 1: 2025-01-05
        {
            "id": "20250105-06-01-01",
            "date": "2025-01-05",
            "race_name": "中山ダート1200",
            "horse": "テストホースA",
            "venue": "中山",
            "surface": "ダート",
            "distance": 1200,
            "direction": "右",
            "loop": None,
            "course_code": None,
            "meeting_day": 1,
            "race_class": "1勝",
            "field_size": 2,
            "sire": "ロードカナロア",
            "sire_line": "キングカメハメハ系",
            "broodmare_sire": "サンデーサイレンス",
            "broodmare_sire_line": "サンデー系",
            "farm": "ノーザンF",
            "sex": "牡",
            "age": 3,
            "body_weight": 480,
            "weight_diff": 0,
            "prev_finish": None,
            "finish_time_sec": 72.1,
            "best_course_time_sec": None,
            "best_course_going": None,
            "prev_margin_sec": None,
            "prev_margin_label": None,
            "distance_change": "同距離",
            "interval": "休み明け",
            "speed_index": None,
            "jockey": "ルメール",
            "jockey_change": "あり",
            "ride_streak": None,
            "trainer": "木村哲也",
            "center": "美浦",
            "owner": "クラブ",
            "gate": 1,
            "running_style": "逃げ",
            "popularity": 1,
            "track_condition": "良",
            "cushion": None,
            "first_3f": 34.5,
            "last_3f": 37.6,
            "lap_type": "前傾ラップ",
            "pci": 46.0,
            "pci3": 47.0,
            "rpci": 46.5,
            "finish": 1,
            "win_odds": 2.1,
            "place_odds": 1.2,
            "win_payout": 210,
            "place_payout": 120,
        },
        {
            "id": "20250105-06-01-02",
            "date": "2025-01-05",
            "race_name": "中山ダート1200",
            "horse": "テストホースB",
            "venue": "中山",
            "surface": "ダート",
            "distance": 1200,
            "direction": "右",
            "loop": None,
            "course_code": None,
            "meeting_day": 1,
            "race_class": "1勝",
            "field_size": 2,
            "sire": "キズナ",
            "sire_line": "サンデー系",
            "broodmare_sire": "クロフネ",
            "broodmare_sire_line": "ノーザンダンサー系",
            "farm": "社台F",
            "sex": "牝",
            "age": 3,
            "body_weight": 450,
            "weight_diff": -4,
            "prev_finish": None,
            "finish_time_sec": 72.5,
            "best_course_time_sec": None,
            "best_course_going": None,
            "prev_margin_sec": None,
            "prev_margin_label": None,
            "distance_change": "同距離",
            "interval": "休み明け",
            "speed_index": None,
            "jockey": "戸崎圭太",
            "jockey_change": "あり",
            "ride_streak": None,
            "trainer": "堀宣行",
            "center": "美浦",
            "owner": "個人",
            "gate": 2,
            "running_style": "差し",
            "popularity": 2,
            "track_condition": "良",
            "cushion": None,
            "first_3f": 34.5,
            "last_3f": 36.9,
            "lap_type": "前傾ラップ",
            "pci": 48.5,
            "pci3": 47.0,
            "rpci": 46.5,
            "finish": 2,
            "win_odds": 0.0,  # オッズ欠損ケース
            "place_odds": 0.0,
            "win_payout": 0,
            "place_payout": 0,
        },
        # Day 2: 2025-02-16 (中5週 = 42日 -> 中4〜8週, +400m 距離延長, 継続2戦目)
        {
            "id": "20250216-05-05-01",
            "date": "2025-02-16",
            "race_name": "東京ダート1600",
            "horse": "テストホースA",
            "venue": "東京",
            "surface": "ダート",
            "distance": 1600,
            "direction": "左",
            "loop": None,
            "course_code": None,
            "meeting_day": 6,
            "race_class": "2勝",
            "field_size": 1,
            "sire": "ロードカナロア",
            "sire_line": "キングカメハメハ系",
            "broodmare_sire": "サンデーサイレンス",
            "broodmare_sire_line": "サンデー系",
            "farm": "ノーザンF",
            "sex": "牡",
            "age": 3,
            "body_weight": 484,
            "weight_diff": 4,
            "prev_finish": None,
            "finish_time_sec": 97.0,
            "best_course_time_sec": None,
            "best_course_going": None,
            "prev_margin_sec": None,
            "prev_margin_label": None,
            "distance_change": "距離延長",
            "interval": "休み明け",
            "speed_index": None,
            "jockey": "ルメール",
            "jockey_change": "なし",
            "ride_streak": None,
            "trainer": "木村哲也",
            "center": "美浦",
            "owner": "クラブ",
            "gate": 1,
            "running_style": "先行",
            "popularity": 1,
            "track_condition": "良",
            "cushion": None,
            "first_3f": 35.2,
            "last_3f": 36.8,
            "lap_type": "ミドルペース",
            "pci": 51.0,
            "pci3": 51.0,
            "rpci": 51.0,
            "finish": 1,
            "win_odds": 1.8,
            "place_odds": 1.1,
            "win_payout": 180,
            "place_payout": 110,
        },
        # Day 3: 2025-02-23 (連闘 7日, 同距離, 継続3戦目)
        {
            "id": "20250223-05-06-03",
            "date": "2025-02-23",
            "race_name": "東京ダート1600",
            "horse": "テストホースA",
            "venue": "東京",
            "surface": "ダート",
            "distance": 1600,
            "direction": "左",
            "loop": None,
            "course_code": None,
            "meeting_day": 8,
            "race_class": "3勝",
            "field_size": 1,
            "sire": "ロードカナロア",
            "sire_line": "キングカメハメハ系",
            "broodmare_sire": "サンデーサイレンス",
            "broodmare_sire_line": "サンデー系",
            "farm": "ノーザンF",
            "sex": "牡",
            "age": 3,
            "body_weight": 482,
            "weight_diff": -2,
            "prev_finish": None,
            "finish_time_sec": 98.2,
            "best_course_time_sec": None,
            "best_course_going": None,
            "prev_margin_sec": None,
            "prev_margin_label": None,
            "distance_change": "同距離",
            "interval": "連闘",
            "speed_index": None,
            "jockey": "ルメール",
            "jockey_change": "なし",
            "ride_streak": None,
            "trainer": "木村哲也",
            "center": "美浦",
            "owner": "クラブ",
            "gate": 3,
            "running_style": "差し",
            "popularity": 2,
            "track_condition": "稍重",
            "cushion": None,
            "first_3f": 35.5,
            "last_3f": 37.5,
            "lap_type": "ミドルペース",
            "pci": 50.2,
            "pci3": 50.2,
            "rpci": 50.2,
            "finish": 4,
            "win_odds": 3.5,
            "place_odds": 0.0,
            "win_payout": 0,
            "place_payout": 0,
        },
    ]
    return pd.DataFrame(rows)


def test_no_leak_columns_in_features() -> None:
    feat = set(FEATURE_COLUMNS)
    assert not (feat & set(POST_RACE_LEAK_COLUMNS))
    assert not (feat & set(TARGET_COLUMNS))
    assert not (feat & set(MARKET_COLUMNS))


def test_point_in_time_and_future_invariance() -> None:
    raw = _sample_raw()
    ds1 = build_feature_dataframe(raw)

    # 2025-02-16（Day 2）と 2025-02-23（Day 3）のレース後結果を大幅に改変しても、
    # Day 1（2025-01-05）および Day 2（2025-02-16）の「特徴量」は1ビットも変わってはならない
    altered = raw.copy()
    mask_future = altered["date"] >= "2025-02-16"
    altered.loc[mask_future, "finish"] = 12
    altered.loc[mask_future, "finish_time_sec"] = 110.0
    altered.loc[mask_future, "running_style"] = "追込"
    altered.loc[mask_future, "win_odds"] = 99.9
    altered.loc[mask_future, "place_odds"] = 25.0
    ds2 = build_feature_dataframe(altered)

    check_cols = list(FEATURE_COLUMNS)
    day12_mask = ds1["date"] <= "2025-02-16"
    pd.testing.assert_frame_equal(
        ds1.loc[day12_mask, check_cols].reset_index(drop=True),
        ds2.loc[day12_mask, check_cols].reset_index(drop=True),
        check_exact=True,
    )


def test_feature_values_and_missing_handling() -> None:
    ds = build_feature_dataframe(_sample_raw())

    # Day 1 馬B: win_odds=0.0 は NaN 管理
    row_b = ds[ds["horse"] == "テストホースB"].iloc[0]
    assert np.isnan(row_b["win_odds_clean"])
    assert row_b["has_valid_odds"] == 0
    assert row_b["career_starts"] == 0

    # Day 2 馬A: 42日ぶり(+400m延長)、継続2戦目、前走勝ちタイム差0.4秒
    day2_a = ds[(ds["horse"] == "テストホースA") & (ds["date"] == "2025-02-16")].iloc[0]
    assert day2_a["days_since_prev"] == 42
    assert day2_a["rotation_5cat"] == "中4〜8週"
    assert day2_a["distance_diff"] == 400
    assert day2_a["distance_change_5cat"] == "+400m以上"
    assert day2_a["ride_streak_count"] == 2
    assert day2_a["jockey_change_flag"] == 0
    assert day2_a["prev1_finish"] == 1
    assert day2_a["prev1_margin_sec"] == pytest.approx(0.4, abs=0.01)
    assert day2_a["prev1_running_style"] == "逃げ"
    assert np.isnan(day2_a["impost"])
    assert np.isnan(day2_a["cushion"])

    # Day 3 馬A: 7日ぶり(連闘)、同距離、継続3戦目、同コース持ちタイム=97.0
    day3_a = ds[(ds["horse"] == "テストホースA") & (ds["date"] == "2025-02-23")].iloc[0]
    assert day3_a["days_since_prev"] == 7
    assert day3_a["rotation_5cat"] == "連闘"
    assert day3_a["distance_change_5cat"] == "同距離・微差"
    assert day3_a["ride_streak_count"] == 3
    assert day3_a["best_course_time_sec"] == pytest.approx(97.0, abs=0.01)


def test_boundaries() -> None:
    assert _rotation_5cat(None) == "初出走・不明"
    assert _rotation_5cat(7) == "連闘"
    assert _rotation_5cat(14) == "中1週"
    assert _rotation_5cat(28) == "中2〜3週"
    assert _rotation_5cat(49) == "中4〜8週"
    assert _rotation_5cat(70) == "中9週以上"

    assert _distance_change_5cat(None) == "初出走・不明"
    assert _distance_change_5cat(400) == "+400m以上"
    assert _distance_change_5cat(200) == "+200m〜+399m"
    assert _distance_change_5cat(100) == "同距離・微差"
    assert _distance_change_5cat(-200) == "-200m〜-399m"
    assert _distance_change_5cat(-400) == "-400m以下"


def test_built_parquet_integrity_if_exists() -> None:
    path = ML_DIR / "data" / "dataset.parquet"
    if not path.exists():
        pytest.skip("dataset.parquet 未生成のためスキップ")
    ds = pd.read_parquet(path)
    assert len(ds) > 400_000
    assert ds.duplicated(subset=["race_key", "horse_number"]).sum() == 0
    has_prev = ds["prev1_date"] != ""
    assert (ds.loc[has_prev, "prev1_date"] < ds.loc[has_prev, "date"]).all()
    assert not (set(FEATURE_COLUMNS) & set(POST_RACE_LEAK_COLUMNS))


def test_new_v2_viewpoints_and_training_benchmarks() -> None:
    # Verify: consecutive 4+ rides, maiden career1 overrated risk, overseas return, training benchmark comparison
    rows = []
    # Build 12 prior workouts so benchmark has >=10 samples before target race
    wo_rows = []
    for k in range(12):
        d = f"2025-01-{k+1:02d}"
        h = f"ベンチ馬{k}"
        bid = f"20221000{k:02d}"
        rows.append({
            "id": f"202501{k+2:02d}-06-01-01",
            "date": f"2025-01-{k+2:02d}",
            "race_name": "中山芝1600",
            "horse": h,
            "blood_id": bid,
            "venue": "中山", "surface": "芝", "distance": 1600, "direction": "右",
            "loop": None, "course_code": "A", "meeting_day": 1, "race_class": "未勝利",
            "field_size": 1, "sire": "キズナ", "sire_line": "サンデー系",
            "broodmare_sire": "クロフネ", "broodmare_sire_line": "ノーザンダンサー系",
            "farm": "ノーザンF", "sex": "牡", "age": 3, "body_weight": 480, "weight_diff": 0,
            "impost": 56.0, "finish_time_sec": 95.0, "jockey": "戸崎圭太", "trainer": "堀宣行",
            "center": "美浦", "owner": "クラブ", "gate": 1, "running_style": "先行",
            "popularity": 1, "track_condition": "良", "cushion": None,
            "first_3f": 35.0, "last_3f": 34.5, "lap_type": "ミドルペース",
            "pci": 50.0, "pci3": 50.0, "rpci": 50.0, "finish": 1,
            "win_odds": 2.0, "place_odds": 1.1, "win_payout": 200, "place_payout": 110,
            "prev_finish": None, "best_course_time_sec": None, "best_course_going": None,
            "prev_margin_sec": None, "prev_margin_label": None, "distance_change": "同距離",
            "interval": "休み明け", "speed_index": None, "jockey_change": "なし", "ride_streak": None,
        })
        wo_rows.append({
            "blood_id": bid, "date": d, "time": "0700", "location": "栗東", "course": "坂路",
            "rotation": "", "t6f": np.nan, "t5f": np.nan, "t4f": 54.0, "t3f": 39.0,
            "t2f": 25.5, "t1f": 12.8, "lap4": 15.0, "lap3": 13.5, "lap2": 12.7, "lap1": 12.8,
        })

    # Target horse: debut slow 2nd in 新馬 -> runs 未勝利 (career1 overrated risk), plus fast workout
    for idx_r, (dt, rcls, fin, ft) in enumerate([
        ("2025-01-20", "新馬", 2, 100.5),
        ("2025-02-10", "未勝利", 1, 95.0),
        ("2025-03-01", "1勝", 2, 94.8),
        ("2025-03-22", "1勝", 1, 94.5),
        ("2025-06-01", "G1", 3, 93.8),
    ]):
        rows.append({
            "id": f"{dt.replace('-', '')}-05-11-01",
            "date": dt, "race_name": "東京芝1600", "horse": "テストスター", "blood_id": "2022999999",
            "venue": "東京", "surface": "芝", "distance": 1600, "direction": "左",
            "loop": None, "course_code": "A", "meeting_day": 1, "race_class": rcls,
            "field_size": 2, "sire": "ロードカナロア", "sire_line": "キングカメハメハ系",
            "broodmare_sire": "サンデーサイレンス", "broodmare_sire_line": "サンデー系",
            "farm": "ノーザンF", "sex": "牡", "age": 3, "body_weight": 486, "weight_diff": 2,
            "impost": 57.0, "finish_time_sec": ft, "jockey": "川田将雅", "trainer": "友道康夫",
            "center": "栗東", "owner": "クラブ", "gate": 1, "running_style": "先行",
            "popularity": 1, "track_condition": "良", "cushion": None,
            "first_3f": 35.0, "last_3f": 34.0, "lap_type": "ミドルペース",
            "pci": 52.0, "pci3": 52.0, "rpci": 52.0, "finish": fin,
            "win_odds": 2.5, "place_odds": 1.2, "win_payout": 250 if fin == 1 else 0, "place_payout": 120,
            "prev_finish": None, "best_course_time_sec": None, "best_course_going": None,
            "prev_margin_sec": None, "prev_margin_label": None, "distance_change": "同距離",
            "interval": "休み明け", "speed_index": None, "jockey_change": "なし", "ride_streak": None,
        })
    # Fast workout before 2025-02-10
    wo_rows.append({
        "blood_id": "2022999999", "date": "2025-02-06", "time": "0715", "location": "栗東", "course": "坂路",
        "rotation": "", "t6f": np.nan, "t5f": np.nan, "t4f": 51.8, "t3f": 37.4,
        "t2f": 24.1, "t1f": 11.9, "lap4": 14.4, "lap3": 13.3, "lap2": 12.2, "lap1": 11.9,
    })
    # Overseas race between 2025-03-22 and 2025-06-01 (Dubai Turf on 2025-04-05)
    ov_df = pd.DataFrame([{
        "date": "2025-04-05", "venue_code": "C7", "race_no": 7, "race_name": "ドバイターフ",
        "grade_code": "A", "distance": 1800, "blood_id": "2022999999", "horse": "テストスター",
        "finish": 4, "jockey": "川田将雅",
    }])

    ds = build_feature_dataframe(
        pd.DataFrame(rows),
        workouts_df=pd.DataFrame(wo_rows),
        overseas_df=ov_df,
        auto_load_external=False,
    )
    m_row = ds[(ds["horse"] == "テストスター") & (ds["date"] == "2025-02-10")].iloc[0]
    assert m_row["is_maiden_career1"] == 1
    assert m_row["is_maiden_from_debut"] == 1
    assert m_row["impost"] == pytest.approx(57.0)
    assert m_row["train_4f_diff_vs_bench"] > 1.5
    assert m_row["train_bench_zscore"] > 1.0

    s4_row = ds[(ds["horse"] == "テストスター") & (ds["date"] == "2025-03-22")].iloc[0]
    assert s4_row["ride_streak_count"] == 4
    assert s4_row["ride_streak_ge4_flag"] == 1

    g1_row = ds[(ds["horse"] == "テストスター") & (ds["date"] == "2025-06-01")].iloc[0]
    assert g1_row["is_return_from_overseas"] == 1
    assert g1_row["is_overseas_return_to_g1"] == 1
    assert g1_row["days_since_overseas"] == pytest.approx(57.0)
    assert g1_row["overseas_career_starts"] == 1
