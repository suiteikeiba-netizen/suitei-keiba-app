"""Phase 8 unit & integration tests for live upcoming_races inference & API sync."""

from __future__ import annotations

from datetime import datetime
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from predict_upcoming import (  # noqa: E402
    JST,
    LATEST_OUTPUT_PATH,
    RAW_DATA_PATH,
    build_model_runs_records,
    has_real_market_odds,
    is_race_past_lock_cutoff,
    parse_lock_cutoff_jst,
    parse_race_class_from_label,
    partition_locked_predictions,
    predict_upcoming_races,
    preserve_locked_races_in_payload,
)


def test_parse_class_and_has_real_market_odds() -> None:
    assert parse_race_class_from_label("10:05 2歳未勝利") == "未勝利"
    assert parse_race_class_from_label("15:40 チャンピオンズC G1") == "G1"
    assert parse_race_class_from_label("15:35 阪神C || 3歳以上 オープン || 内 || 晴 || B") == "G2"
    assert parse_race_class_from_label("15:25 ターコイズS || 3歳以上 オープン || 外 || 晴 || C") == "G3"
    assert parse_race_class_from_label("11:10 2歳新馬") == "新馬"

    fake_df = pd.DataFrame(
        {
            "horse_number": [1, 2, 3],
            "popularity": [1, 2, 3],
            "win_odds": [0.0, 0.0, 0.0],
        }
    )
    assert not has_real_market_odds(fake_df)

    real_df = pd.DataFrame(
        {
            "horse_number": [1, 2, 3],
            "popularity": [2, 1, 3],
            "win_odds": [3.5, 2.1, 6.8],
        }
    )
    assert has_real_market_odds(real_df)


def test_build_model_runs_records() -> None:
    models = build_model_runs_records()
    by_ver = {m["model_version"]: m for m in models}
    assert "ensemble_lgbm_cb_v1" in by_ver
    assert by_ver["ensemble_lgbm_cb_v1"]["is_active"] is True
    assert by_ver["lgbm_win_v1"]["is_active"] is False
    assert by_ver["catboost_win_v1"]["is_active"] is False
    assert by_ver["upset_v1"]["is_active"] is True
    assert by_ver["upset_v1"]["role"] == "upset_prediction"


def test_predict_upcoming_races_end_to_end_with_and_without_odds() -> None:
    # Use tiny 4-row historical context to keep test fast while exercising full PIT pipeline
    hist_sample = pd.read_parquet(RAW_DATA_PATH).head(40).copy()

    upcoming_rows = [
        # Race 1: valid market odds + 1 scratched horse
        {
            "id": "2026-12-06|中山|11-1",
            "race_id": "2026-12-06|中山|11",
            "race_label": "15:25 テストS OP",
            "venue": "中山",
            "race_no": 11,
            "surface": "芝",
            "distance": 1800,
            "direction": "右",
            "track_condition": "良",
            "gate": 1,
            "horse_number": 1,
            "horse": str(hist_sample.iloc[0]["horse"]),
            "sex": "牡",
            "age": 4,
            "impost": 57.0,
            "jockey": "C.ルメール",
            "trainer": "木村哲也",
            "sire": "ロードカナロア",
            "running_style": "先行",
            "popularity": 1,
            "win_odds": 2.4,
            "is_scratched": False,
            "prev_speed_index": 98,
        },
        {
            "id": "2026-12-06|中山|11-2",
            "race_id": "2026-12-06|中山|11",
            "race_label": "15:25 テストS OP",
            "venue": "中山",
            "race_no": 11,
            "surface": "芝",
            "distance": 1800,
            "direction": "右",
            "track_condition": "良",
            "gate": 2,
            "horse_number": 2,
            "horse": "テストダミーホースA",
            "sex": "牝",
            "age": 4,
            "impost": 55.0,
            "jockey": "川田将雅",
            "trainer": "中内田充",
            "sire": "キズナ",
            "running_style": "差し",
            "popularity": 2,
            "win_odds": 4.2,
            "is_scratched": False,
            "prev_speed_index": 95,
        },
        {
            "id": "2026-12-06|中山|11-3",
            "race_id": "2026-12-06|中山|11",
            "race_label": "15:25 テストS OP",
            "venue": "中山",
            "race_no": 11,
            "surface": "芝",
            "distance": 1800,
            "direction": "右",
            "track_condition": "良",
            "gate": 3,
            "horse_number": 3,
            "horse": "テスト取消馬B",
            "sex": "牡",
            "age": 5,
            "impost": 57.0,
            "jockey": "武豊",
            "trainer": "友道康夫",
            "sire": "エピファネイア",
            "running_style": "追込",
            "popularity": 3,
            "win_odds": 0.0,
            "is_scratched": True,
            "prev_speed_index": None,
        },
        {
            "id": "2026-12-06|中山|11-4",
            "race_id": "2026-12-06|中山|11",
            "race_label": "15:25 テストS OP",
            "venue": "中山",
            "race_no": 11,
            "surface": "芝",
            "distance": 1800,
            "direction": "右",
            "track_condition": "良",
            "gate": 4,
            "horse_number": 4,
            "horse": "テストダミーホースE",
            "sex": "牡",
            "age": 4,
            "impost": 57.0,
            "jockey": "横山武史",
            "trainer": "鹿戸雄一",
            "sire": "ハーツクライ",
            "running_style": "差し",
            "popularity": 3,
            "win_odds": 3.5,
            "is_scratched": False,
            "prev_speed_index": 90,
        },
        {
            "id": "2026-12-06|中山|11-5",
            "race_id": "2026-12-06|中山|11",
            "race_label": "15:25 テストS OP",
            "venue": "中山",
            "race_no": 11,
            "surface": "芝",
            "distance": 1800,
            "direction": "右",
            "track_condition": "良",
            "gate": 5,
            "horse_number": 5,
            "horse": "テストダミーホースF",
            "sex": "牝",
            "age": 4,
            "impost": 55.0,
            "jockey": "戸崎圭太",
            "trainer": "手塚貴久",
            "sire": "ディープインパクト",
            "running_style": "追込",
            "popularity": 4,
            "win_odds": 5.5,
            "is_scratched": False,
            "prev_speed_index": 88,
        },
        # Race 2: pre-odds (win_odds == 0.0, popularity == horse_number placeholder)
        {
            "id": "2026-12-06|阪神|1-1",
            "race_id": "2026-12-06|阪神|1",
            "race_label": "09:55 2歳未勝利",
            "venue": "阪神",
            "race_no": 1,
            "surface": "ダート",
            "distance": 1400,
            "direction": "右",
            "track_condition": "良",
            "gate": 1,
            "horse_number": 1,
            "horse": "テスト新馬C",
            "sex": "牡",
            "age": 2,
            "impost": 56.0,
            "jockey": "坂井瑠星",
            "trainer": "矢作芳人",
            "sire": "ロードカナロア",
            "running_style": "逃げ",
            "popularity": 1,
            "win_odds": 0.0,
            "is_scratched": False,
            "prev_speed_index": None,
        },
        {
            "id": "2026-12-06|阪神|1-2",
            "race_id": "2026-12-06|阪神|1",
            "race_label": "09:55 2歳未勝利",
            "venue": "阪神",
            "race_no": 1,
            "surface": "ダート",
            "distance": 1400,
            "direction": "右",
            "track_condition": "良",
            "gate": 2,
            "horse_number": 2,
            "horse": "テスト新馬D",
            "sex": "牝",
            "age": 2,
            "impost": 55.0,
            "jockey": "松山弘平",
            "trainer": "杉山晴紀",
            "sire": "キズナ",
            "running_style": "先行",
            "popularity": 2,
            "win_odds": 0.0,
            "is_scratched": False,
            "prev_speed_index": None,
        },
    ]

    res = predict_upcoming_races(upcoming_rows, hist_raw=hist_sample)
    races = {r["race_id"]: r for r in res["races"]}
    horses = res["horses"]

    assert set(races.keys()) == {"2026-12-06|中山|11", "2026-12-06|阪神|1"}
    assert races["2026-12-06|中山|11"]["venue"] == "中山"
    assert races["2026-12-06|阪神|1"]["venue"] == "阪神"
    assert races["2026-12-06|中山|11"]["has_market_odds"] is True
    assert races["2026-12-06|中山|11"]["upset_model_version"] == "upset_v1"
    assert races["2026-12-06|阪神|1"]["has_market_odds"] is False
    assert races["2026-12-06|阪神|1"]["upset_model_version"] == "upset_v1_no_odds"

    for rid in races:
        active_probs = [h["ai_win_prob"] for h in horses if h["race_id"] == rid and not h["is_scratched"]]
        assert np.isclose(sum(active_probs), 1.0, atol=1e-4)

    scratched = next(h for h in horses if h["id"] == "2026-12-06|中山|11-3")
    assert scratched["is_scratched"] is True
    assert scratched["ai_win_prob"] == 0.0
    assert scratched["ev_computable"] is False

    pre_odds_horses = [h for h in horses if h["race_id"] == "2026-12-06|阪神|1"]
    assert all(not h["ev_computable"] and h["expected_roi"] is None for h in pre_odds_horses)

    with_odds_horses = [h for h in horses if h["race_id"] == "2026-12-06|中山|11" and not h["is_scratched"]]
    assert all(h["ev_computable"] and h["expected_roi"] is not None for h in with_odds_horses)


def test_ten_minute_pre_post_lock_protection() -> None:
    cutoff = parse_lock_cutoff_jst("2026-12-12|中山|11", "15:30 テストS || 3歳以上 オープン || 内 || 晴 || L")
    assert cutoff == datetime(2026, 12, 12, 15, 20, 0, tzinfo=JST)

    before_lock, _ = is_race_past_lock_cutoff(
        "2026-12-12|中山|11",
        "15:30 テストS",
        has_payouts=False,
        now_jst=datetime(2026, 12, 12, 15, 19, 59, tzinfo=JST),
    )
    assert before_lock is False

    at_lock, _ = is_race_past_lock_cutoff(
        "2026-12-12|中山|11",
        "15:30 テストS",
        has_payouts=False,
        now_jst=datetime(2026, 12, 12, 15, 20, 0, tzinfo=JST),
    )
    assert at_lock is True

    payload = {
        "races": [
            {"race_id": "2026-12-12|中山|1", "metadata": {"locked": True, "lockCutoffAt": "2026-12-12T09:55:00+09:00"}},
            {"race_id": "2026-12-12|中山|2", "metadata": {"locked": True, "lockCutoffAt": "2026-12-12T10:25:00+09:00"}},
            {"race_id": "2026-12-12|中山|11", "metadata": {"locked": False, "lockCutoffAt": "2026-12-12T15:20:00+09:00"}},
        ],
        "horses": [
            {"id": "2026-12-12|中山|1-1", "race_id": "2026-12-12|中山|1"},
            {"id": "2026-12-12|中山|2-1", "race_id": "2026-12-12|中山|2"},
            {"id": "2026-12-12|中山|11-1", "race_id": "2026-12-12|中山|11"},
        ],
    }
    existing = {
        "2026-12-12|中山|1": {"race_id": "2026-12-12|中山|1", "predicted_at": "2026-12-12T09:50:00+09:00", "metadata": {"locked": True, "lockedAt": "2026-12-12T09:50:00+09:00"}},
        "2026-12-12|中山|2": {"race_id": "2026-12-12|中山|2", "predicted_at": "2026-12-12T10:20:00+09:00", "metadata": {"locked": False, "updatedAt": "2026-12-12T10:20:00+09:00"}},
    }
    r_up, h_up, patches, skipped = partition_locked_predictions(payload, existing)
    assert skipped == ["2026-12-12|中山|1"]
    assert [rid for rid, _ in patches] == ["2026-12-12|中山|2"]
    assert patches[0][1]["locked"] is True
    assert patches[0][1]["lockedAt"] == "2026-12-12T10:20:00+09:00"
    assert [r["race_id"] for r in r_up] == ["2026-12-12|中山|11"]
    assert [h["id"] for h in h_up] == ["2026-12-12|中山|11-1"]

    # Local JSON cache preservation must also keep locked & newly-locked race numbers intact
    existing_local = {
        "races": [
            {"race_id": "2026-12-12|中山|1", "upset_score": 41.0, "metadata": {"locked": True, "lockedAt": "2026-12-12T09:50:00+09:00"}},
            {"race_id": "2026-12-12|中山|2", "upset_score": 52.0, "metadata": {"locked": False, "updatedAt": "2026-12-12T10:20:00+09:00"}},
            {"race_id": "2026-12-12|中山|11", "upset_score": 48.0, "metadata": {"locked": False}},
        ],
        "horses": [
            {"id": "2026-12-12|中山|1-1", "race_id": "2026-12-12|中山|1", "expected_roi": 180.0},
            {"id": "2026-12-12|中山|2-1", "race_id": "2026-12-12|中山|2", "expected_roi": 210.0},
            {"id": "2026-12-12|中山|11-1", "race_id": "2026-12-12|中山|11", "expected_roi": 90.0},
        ],
    }
    fresh_payload = {
        "races": [
            {"race_id": "2026-12-12|中山|1", "upset_score": 99.0, "metadata": {"locked": True}},
            {"race_id": "2026-12-12|中山|2", "upset_score": 88.0, "metadata": {"locked": True}},
            {"race_id": "2026-12-12|中山|11", "upset_score": 55.0, "metadata": {"locked": False}},
        ],
        "horses": [
            {"id": "2026-12-12|中山|1-1", "race_id": "2026-12-12|中山|1", "expected_roi": 50.0},
            {"id": "2026-12-12|中山|2-1", "race_id": "2026-12-12|中山|2", "expected_roi": 60.0},
            {"id": "2026-12-12|中山|11-1", "race_id": "2026-12-12|中山|11", "expected_roi": 125.0},
        ],
    }
    merged = preserve_locked_races_in_payload(
        fresh_payload,
        existing_local,
        protected_race_ids=set(skipped),
        lock_patches=patches,
    )
    by_rid = {r["race_id"]: r for r in merged["races"]}
    by_hid = {h["id"]: h for h in merged["horses"]}
    assert by_rid["2026-12-12|中山|1"]["upset_score"] == 41.0
    assert by_rid["2026-12-12|中山|2"]["upset_score"] == 52.0
    assert by_rid["2026-12-12|中山|2"]["metadata"]["locked"] is True
    assert by_rid["2026-12-12|中山|11"]["upset_score"] == 55.0
    assert by_hid["2026-12-12|中山|1-1"]["expected_roi"] == 180.0
    assert by_hid["2026-12-12|中山|2-1"]["expected_roi"] == 210.0
    assert by_hid["2026-12-12|中山|11-1"]["expected_roi"] == 125.0
