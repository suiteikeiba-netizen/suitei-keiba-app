"""Phase 8: Real-time AI prediction & model registry sync pipeline.

Connects the trained ML models (`ensemble_lgbm_cb_v1`, `lgbm_win_v1`,
`catboost_win_v1`, `upset_v1`) to live `upcoming_races` data:
1. Fetches active `upcoming_races` rows from Supabase (or offline JSON fixture).
2. Reuses `ml/features.py::build_feature_dataframe` on `raw_race_entries` +
   upcoming runners for zero train-serve skew.
3. Runs Ensemble (`lgbm_win_v1` + `catboost_win_v1`), Calibrator (100% per race),
   Expected Value (`expected_value.py`), and Upset Prediction (`upset_v1`,
   auto-switching to `no_odds` models before odds/popularity open).
4. Saves `ml/artifacts/latest_upcoming_predictions.json` and upserts to Supabase
   tables (`ai_model_runs`, `ai_race_predictions`, `ai_horse_predictions`).
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import http.client
import json
from pathlib import Path
import pickle
import re
import socket
import sys
import time
from typing import Any
import urllib.error
import urllib.parse
import urllib.request

import lightgbm as lgb
import numpy as np
import pandas as pd
from catboost import CatBoostClassifier, Pool

ML_DIR = Path(__file__).resolve().parent
ROOT_DIR = ML_DIR.parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from calibrator_model import clip_prob, logit_prob  # noqa: E402
from compare_models import _blend_raw_prob  # noqa: E402
from expected_value import compute_expected_value_frame  # noqa: E402
from features import FEATURE_VERSION, OVERSEAS_PATH, build_feature_dataframe  # noqa: E402
from metrics import build_race_prediction_frame  # noqa: E402
from pit_speed_index import compute_pit_csi_history, norm_horse_name  # noqa: E402
from train_catboost import prepare_catboost_matrix  # noqa: E402
from train_lgbm import prepare_matrix  # noqa: E402
from training_benchmarks import (  # noqa: E402
    BENCHMARKS_PATH,
    WORKOUTS_PATH,
    benchmark_class_group,
    evaluate_training_badge,
)
from upset_features import (  # noqa: E402
    UPSET_FEATURE_COLUMNS,
    UPSET_NO_ODDS_FEATURE_COLUMNS,
    build_race_upset_features,
    prepare_upset_matrix,
)
from upset_model import _expit, _logit, _predict_market_prior, assign_upset_tier, compute_upset_score  # noqa: E402

RAW_DATA_PATH = ML_DIR / "data" / "raw_race_entries.parquet"
LGBM_DIR = ML_DIR / "artifacts" / "lgbm_win_v1"
CB_DIR = ML_DIR / "artifacts" / "catboost_win_v1"
ENS_DIR = ML_DIR / "artifacts" / "ensemble_lgbm_cb_v1"
UPSET_DIR = ML_DIR / "artifacts" / "upset_v1"
PHASE7_REPORT_PATH = ML_DIR / "artifacts" / "model_comparison_phase7.json"
LATEST_OUTPUT_PATH = ML_DIR / "artifacts" / "latest_upcoming_predictions.json"

VENUE_TO_CODE: dict[str, str] = {
    "札幌": "01",
    "函館": "02",
    "福島": "03",
    "新潟": "04",
    "東京": "05",
    "中山": "06",
    "中京": "07",
    "京都": "08",
    "阪神": "09",
    "小倉": "10",
}


JST = timezone(timedelta(hours=9))
LOCK_MINUTES_BEFORE_POST = 10


def parse_lock_cutoff_jst(race_id: str, race_label: str) -> datetime | None:
    """Parse `YYYY-MM-DD|...` and `HH:MM ...` into JST post_time - 10 minutes."""
    m_date = re.match(r"^(\d{4})-(\d{2})-(\d{2})\|", str(race_id or ""))
    if not m_date:
        return None
    head = str(race_label or "").split("||", 1)[0].strip()
    m_time = re.match(r"^(\d{1,2}):(\d{2})\b", head)
    if not m_time:
        return None
    try:
        post_dt = datetime(
            int(m_date.group(1)),
            int(m_date.group(2)),
            int(m_date.group(3)),
            int(m_time.group(1)),
            int(m_time.group(2)),
            0,
            tzinfo=JST,
        )
    except ValueError:
        return None
    return post_dt - timedelta(minutes=LOCK_MINUTES_BEFORE_POST)


def is_race_past_lock_cutoff(
    race_id: str,
    race_label: str,
    has_payouts: bool = False,
    now_jst: datetime | None = None,
) -> tuple[bool, datetime | None]:
    now_dt = now_jst or datetime.now(JST)
    cutoff = parse_lock_cutoff_jst(race_id, race_label)
    if has_payouts:
        return True, cutoff
    if cutoff is not None:
        return now_dt >= cutoff, cutoff
    m_date = re.match(r"^(\d{4}-\d{2}-\d{2})\|", str(race_id or ""))
    if m_date:
        return m_date.group(1) < now_dt.strftime("%Y-%m-%d"), None
    return False, None


def load_env_local(env_path: Path | None = None) -> dict[str, str]:
    path = env_path or (ROOT_DIR / ".env.local")
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if s and not s.startswith("#") and "=" in s:
            k, v = s.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def parse_race_class_from_label(race_label: str) -> str:
    label = str(race_label or "")
    parts = [p.strip() for p in label.split("||")]
    grade = parts[4] if len(parts) >= 5 else ""
    if grade in ("A", "F"):
        return "G1"
    if grade in ("B", "G"):
        return "G2"
    if grade in ("C", "H"):
        return "G3"
    if any(tok in label for tok in ("G1", "GⅠ")):
        return "G1"
    if any(tok in label for tok in ("G2", "GⅡ")):
        return "G2"
    if any(tok in label for tok in ("G3", "GⅢ")):
        return "G3"
    for key in ("新馬", "未勝利", "1勝", "2勝", "3勝"):
        if key in label:
            return key
    if "未出走" in label:
        return "未勝利"
    if grade == "L" or any(tok in label for tok in ("OP", "オープン", "(L)")):
        return "OP"
    if "重賞" in label:
        return "G3"
    return "欠損"


def canonical_going(val: Any) -> str:
    s = str(val or "").strip()
    if s in ("良", "稍重", "重", "不良"):
        return s
    if s == "稍":
        return "稍重"
    if s in ("不",):
        return "不良"
    return "良"


def has_real_market_odds(race_rows: pd.DataFrame) -> bool:
    """Mirror src/lib/upcoming.ts::hasPopularityData strictly on active runners."""
    if len(race_rows) == 0:
        return False
    pop = pd.to_numeric(race_rows["popularity"], errors="coerce").fillna(0)
    odds = pd.to_numeric(race_rows["win_odds"], errors="coerce").fillna(0.0)
    num = pd.to_numeric(race_rows["horse_number"], errors="coerce").fillna(0)
    if not (pop > 0).any():
        return False
    has_pos_odds = bool((odds > 0).any())
    all_eq_num = bool((pop == num).all())
    if not has_pos_odds and all_eq_num:
        return False
    return has_pos_odds


UPCOMING_PREDICT_COLUMNS = (
    "id,race_id,race_label,venue,race_no,surface,distance,direction,"
    "track_condition,gate,horse_number,horse,sex,age,impost,jockey,"
    "trainer,sire,running_style,prev_speed_index,"
    "popularity,win_odds,body_weight,body_weight_diff,"
    "cushion_value,is_scratched"
)


def fetch_upcoming_races_from_supabase(
    env: dict[str, str],
    date_from: str | None = None,
    date_to: str | None = None,
) -> list[dict[str, Any]]:
    url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    date_filters = ""
    if date_from:
        date_filters += f"&race_id=gte.{urllib.parse.quote(f'{date_from}|', safe='')}"
    if date_to:
        next_day_iso = (pd.Timestamp(date_to) + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
        date_filters += f"&race_id=lt.{urllib.parse.quote(f'{next_day_iso}|', safe='')}"

    def _fetch_with_select(select_expr: str) -> list[dict[str, Any]]:
        collected: list[dict[str, Any]] = []
        offset = 0
        page_size = 1000
        fetch_timeout = 120
        max_retries = 5
        while True:
            query = (
                f"{url}/rest/v1/upcoming_races?select={select_expr}{date_filters}"
                f"&order=race_id.asc,horse_number.asc&limit={page_size}&offset={offset}"
            )
            req = urllib.request.Request(
                query,
                headers={"apikey": key, "Authorization": f"Bearer {key}"},
            )
            batch: list[dict[str, Any]] | None = None
            last_err: BaseException | None = None
            for attempt in range(1, max_retries + 1):
                try:
                    with urllib.request.urlopen(req, timeout=fetch_timeout) as resp:
                        batch = json.loads(resp.read().decode("utf-8"))
                    last_err = None
                    break
                except urllib.error.HTTPError as err:
                    if (err.code in {408, 429} or err.code >= 500) and attempt < max_retries:
                        last_err = err
                        time.sleep(min(16, 2 ** attempt))
                        continue
                    raise
                except (
                    TimeoutError,
                    urllib.error.URLError,
                    ConnectionError,
                    socket.gaierror,
                    http.client.HTTPException,
                    OSError,
                ) as err:
                    last_err = err
                    if attempt < max_retries:
                        time.sleep(min(16, 2 ** attempt))
                        continue
            if last_err is not None:
                raise last_err
            assert batch is not None
            if not batch:
                break
            collected.extend(batch)
            if len(batch) < page_size:
                break
            offset += page_size
        return collected

    try:
        rows = _fetch_with_select(UPCOMING_PREDICT_COLUMNS)
    except urllib.error.HTTPError as err:
        if err.code == 400:
            rows = _fetch_with_select("*")
        else:
            raise

    if not rows:
        return []

    def row_date(r: dict[str, Any]) -> str:
        return str(r.get("race_id", "")).split("|")[0]

    if date_from:
        rows = [r for r in rows if row_date(r) >= date_from]
    if date_to:
        rows = [r for r in rows if row_date(r) <= date_to]

    if not date_from and not date_to:
        # Keep the latest active meeting weekend (all dates within 3 days of max date)
        dates = sorted({row_date(r) for r in rows if len(row_date(r)) == 10})
        if dates:
            max_dt = pd.Timestamp(dates[-1])
            cutoff = (max_dt - pd.Timedelta(days=3)).strftime("%Y-%m-%d")
            rows = [r for r in rows if row_date(r) >= cutoff]
    return rows


def _build_lookup_maps(hist_raw: pd.DataFrame) -> dict[str, dict[str, str]]:
    """Latest known blood_id / sire_line / bms / farm / center / owner per horse and sire."""
    h_tail = hist_raw.drop_duplicates(subset=["horse"], keep="last")
    s_tail = hist_raw.drop_duplicates(subset=["sire"], keep="last")
    blood_map = (
        dict(zip(h_tail["horse"], h_tail["blood_id"].fillna("").astype(str)))
        if "blood_id" in h_tail.columns
        else {}
    )
    venue_course_map: dict[str, str] = {}
    if "venue" in hist_raw.columns and "course_code" in hist_raw.columns:
        turf_cc = hist_raw[
            (hist_raw.get("surface", "") == "芝")
            & hist_raw["course_code"].isin(["A", "B", "C", "D"])
        ]
        if not turf_cc.empty:
            v_tail = turf_cc.drop_duplicates(subset=["venue"], keep="last")
            venue_course_map = dict(zip(v_tail["venue"].astype(str), v_tail["course_code"].astype(str)))
    return {
        "horse_blood_id": blood_map,
        "horse_bms": dict(zip(h_tail["horse"], h_tail["broodmare_sire"].fillna("欠損"))),
        "horse_bms_line": dict(zip(h_tail["horse"], h_tail["broodmare_sire_line"].fillna("欠損"))),
        "horse_farm": dict(zip(h_tail["horse"], h_tail["farm"].fillna("欠損"))),
        "horse_center": dict(zip(h_tail["horse"], h_tail["center"].fillna("欠損"))),
        "horse_owner": dict(zip(h_tail["horse"], h_tail["owner"].fillna("欠損"))),
        "sire_line": dict(zip(s_tail["sire"], s_tail["sire_line"].fillna("欠損"))),
        "venue_course_code": venue_course_map,
    }


def _resolve_loop(row: pd.Series, race_label: str) -> str:
    raw_col = str(row.get("loop") or "").strip()
    if raw_col in ("内", "外"):
        return raw_col
    parts = [p.strip() for p in race_label.split("||")]
    if len(parts) >= 3 and parts[2] in ("内", "外"):
        return parts[2]
    return ""


def _resolve_course_code(
    row: pd.Series,
    race_label: str,
    venue: str,
    surface: str,
    venue_course_map: dict[str, str],
) -> str:
    raw_col = str(row.get("course_code") or "").strip().upper()
    if raw_col in ("A", "B", "C", "D"):
        return raw_col
    parts = [p.strip().upper() for p in race_label.split("||")]
    if len(parts) >= 6 and parts[5] in ("A", "B", "C", "D"):
        return parts[5]
    if surface == "芝":
        inferred = venue_course_map.get(venue, "")
        if inferred in ("A", "B", "C", "D"):
            return inferred
    return "A"


def map_upcoming_to_raw_rows(
    upcoming_rows: list[dict[str, Any]],
    hist_raw: pd.DataFrame,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Convert upcoming_races dicts into raw_race_entries schema + mapping table."""
    up_df = pd.DataFrame(upcoming_rows).copy()
    up_df["race_date"] = up_df["race_id"].astype(str).str.split("|").str[0]
    up_df["is_scratched"] = up_df.get("is_scratched", False).fillna(False).astype(bool)

    lookups = _build_lookup_maps(hist_raw)

    # Check market odds validity and pre-draw status per race_id on active runners
    valid_market_races: dict[str, bool] = {}
    pre_draw_races: dict[str, bool] = {}
    for rid, grp in up_df[~up_df["is_scratched"]].groupby("race_id", sort=False):
        rid_s = str(rid)
        h_nums = pd.to_numeric(grp["horse_number"], errors="coerce").fillna(0).astype(int)
        g_nums = pd.to_numeric(grp["gate"], errors="coerce").fillna(0).astype(int)
        is_pre = bool((h_nums <= 0).any() or (g_nums <= 0).any())
        pre_draw_races[rid_s] = is_pre
        valid_market_races[rid_s] = False if is_pre else has_real_market_odds(grp)

    active = up_df[~up_df["is_scratched"]].copy().reset_index(drop=True)
    field_sizes = active.groupby("race_id")["horse_number"].transform("count").astype("int64")

    mapped_rows: list[dict[str, Any]] = []
    map_meta: list[dict[str, Any]] = []
    pre_slot_counter: dict[str, int] = {}
    for idx, row in active.iterrows():
        rid = str(row["race_id"])
        rdate = str(row["race_date"])
        ymd = rdate.replace("-", "")
        venue = str(row["venue"])
        vcode = VENUE_TO_CODE.get(venue, "00")
        rno = int(row["race_no"])
        orig_hno = int(pd.to_numeric(row.get("horse_number"), errors="coerce") or 0)
        is_pre = pre_draw_races.get(rid, False)
        if is_pre or orig_hno <= 0:
            slot = pre_slot_counter.get(rid, 0) + 1
            pre_slot_counter[rid] = slot
            hno_for_feat = slot
            gate_for_feat = 0
        else:
            hno_for_feat = orig_hno
            gate_raw = int(pd.to_numeric(row.get("gate"), errors="coerce") or 1)
            gate_for_feat = gate_raw if 1 <= gate_raw <= 8 else 1
        synth_id = f"{ymd}-{vcode}-{rno:02d}-{hno_for_feat:02d}"
        race_key = f"{ymd}-{vcode}-{rno:02d}"

        surface = str(row.get("surface", "芝"))
        going = (
            row.get("going_turf") if surface == "芝" else row.get("going_dirt")
        ) or row.get("track_condition") or "良"

        mkt_ok = valid_market_races.get(rid, False)
        win_odds_val = float(row.get("win_odds") or 0.0) if mkt_ok else 0.0
        pop_val = int(row.get("popularity") or 0) if mkt_ok else 0

        bw = row.get("body_weight")
        wd = row.get("body_weight_diff")
        bw_val = float(bw) if bw is not None and pd.notna(bw) and float(bw) > 0 else np.nan
        wd_val = (
            float(wd)
            if pd.notna(bw_val) and wd is not None and pd.notna(wd) and abs(float(wd)) <= 60.0
            else np.nan
        )

        impost_raw = row.get("impost")
        impost_val = float(impost_raw) if impost_raw is not None and pd.notna(impost_raw) and float(impost_raw) > 0 else np.nan
        horse_name = str(row["horse"])
        sire_name = str(row.get("sire") or "欠損")
        race_label = str(row.get("race_label") or "")
        head_label = race_label.split("||")[0].strip()
        race_name = head_label.split(" ", 1)[1] if " " in head_label else head_label

        mapped_rows.append(
            {
                "id": synth_id,
                "date": rdate,
                "race_name": race_name,
                "horse": horse_name,
                "blood_id": str(row.get("blood_id") or lookups["horse_blood_id"].get(horse_name, "")),
                "venue": venue,
                "surface": surface,
                "distance": int(row["distance"]),
                "direction": str(row.get("direction") or "右"),
                "loop": _resolve_loop(row, race_label),
                "course_code": _resolve_course_code(
                    row, race_label, venue, surface, lookups["venue_course_code"]
                ),
                "meeting_day": 1,
                "race_class": parse_race_class_from_label(race_label),
                "field_size": int(field_sizes.loc[idx]),
                "sire": sire_name,
                "sire_line": lookups["sire_line"].get(sire_name, "その他"),
                "broodmare_sire": lookups["horse_bms"].get(horse_name, "欠損"),
                "broodmare_sire_line": lookups["horse_bms_line"].get(horse_name, "その他"),
                "farm": lookups["horse_farm"].get(horse_name, "その他"),
                "sex": str(row.get("sex") or "牡"),
                "age": int(row.get("age") or 3),
                "body_weight": bw_val,
                "weight_diff": wd_val,
                "impost": impost_val,
                "jockey": str(row.get("jockey") or ""),
                "jockey_code": str(row.get("jockey_code") or ""),
                "trainer": str(row.get("trainer") or ""),
                "center": lookups["horse_center"].get(horse_name, "美浦"),
                "owner": lookups["horse_owner"].get(horse_name, "個人"),
                "gate": gate_for_feat,
                "finish": 99,
                "win_odds": win_odds_val,
                "popularity": pop_val,
                "place_odds": 0.0,
                "win_payout": 0,
                "place_payout": 0,
                "finish_time_sec": np.nan,
                "first_3f": np.nan,
                "last_3f": np.nan,
                "lap_type": "",
                "pci": np.nan,
                "pci3": np.nan,
                "rpci": np.nan,
                "running_style": str(row.get("running_style") or ""),
                "track_condition": canonical_going(going),
                "cushion": row.get("cushion_value") if pd.notna(row.get("cushion_value")) else np.nan,
            }
        )
        map_meta.append(
            {
                "synth_id": synth_id,
                "orig_id": str(row["id"]),
                "orig_race_id": rid,
                "orig_horse_number": 0 if is_pre else orig_hno,
                "is_pre_draw": is_pre,
                "race_key": race_key,
                "race_date": rdate,
                "has_market_odds": mkt_ok,
                "upcoming_prev_speed_index": row.get("prev_speed_index"),
            }
        )

    return pd.DataFrame(mapped_rows), pd.DataFrame(map_meta)


def predict_upcoming_races(
    upcoming_rows: list[dict[str, Any]],
    hist_raw: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """Run full Phase 8 inference on upcoming_races rows (works online or in tests)."""
    t0 = time.time()
    if not upcoming_rows:
        return {"generated_at": datetime.now(timezone.utc).isoformat(), "models": [], "races": [], "horses": []}

    if hist_raw is None:
        if not RAW_DATA_PATH.exists():
            raise FileNotFoundError(f"raw_race_entries.parquet が見つかりません: {RAW_DATA_PATH}")
        hist_raw = pd.read_parquet(RAW_DATA_PATH)

    synth_raw, map_df = map_upcoming_to_raw_rows(upcoming_rows, hist_raw)
    min_up_date = str(synth_raw["date"].min())

    # Strictly keep historical races BEFORE target upcoming date so zero leak occurs
    hist_prior = hist_raw[hist_raw["date"].astype(str) < min_up_date].copy()
    for col in synth_raw.columns:
        if col not in hist_prior.columns:
            hist_prior[col] = np.nan
    for col in hist_prior.columns:
        if col not in synth_raw.columns:
            synth_raw[col] = np.nan

    combined_raw = pd.concat([hist_prior, synth_raw[hist_prior.columns]], ignore_index=True)
    feat_all = build_feature_dataframe(combined_raw)
    feat_up = feat_all[feat_all["id"].isin(set(map_df["synth_id"]))].copy()
    feat_up = feat_up.merge(
        map_df.drop(columns=["race_key"], errors="ignore"),
        left_on="id",
        right_on="synth_id",
        how="inner",
        validate="one_to_one",
    )
    feat_up = feat_up.sort_values(["date", "race_key", "horse_number"], kind="mergesort").reset_index(drop=True)

    # Fill prev1_speed_index from upcoming_races if horse had no speed history in hist_prior
    if "upcoming_prev_speed_index" in feat_up.columns:
        up_sp = pd.to_numeric(feat_up["upcoming_prev_speed_index"], errors="coerce")
        feat_up["prev1_speed_index"] = np.where(
            feat_up["prev1_speed_index"].isna() & up_sp.notna() & (up_sp > 0),
            up_sp,
            feat_up["prev1_speed_index"],
        )

    # 枠順確定前（馬番未確定）レースは枠順・馬番特徴量を完全に中立化（NaN）し、枠順バイアスなしで暫定勝率を算出する
    if "is_pre_draw" in feat_up.columns:
        pre_mask = feat_up["is_pre_draw"].fillna(False).astype(bool)
        if pre_mask.any():
            for col in ("gate", "horse_number", "gate_ratio"):
                if col in feat_up.columns:
                    feat_up[col] = feat_up[col].astype("float64")
                    feat_up.loc[pre_mask, col] = np.nan

    # Load Phase 3 / Phase 4 / Phase 7 win models + Ensemble Calibrator
    lgbm_meta = json.loads((LGBM_DIR / "metadata.json").read_text(encoding="utf-8"))
    ens_cfg = json.loads((ENS_DIR / "ensemble_config.json").read_text(encoding="utf-8"))
    lgbm_booster = lgb.Booster(model_file=str(LGBM_DIR / "model.txt"))
    cb_model = CatBoostClassifier()
    cb_model.load_model(str(CB_DIR / "model.cbm"))
    with (ENS_DIR / "calibrator_v1.pkl").open("rb") as f:
        ens_calibrator = pickle.load(f)

    X_lgbm, _ = prepare_matrix(feat_up, cat_vocab=lgbm_meta["categorical_vocab"])
    X_cb, cb_cats = prepare_catboost_matrix(feat_up)

    p_lgbm_raw = lgbm_booster.predict(X_lgbm)
    p_cb_raw = cb_model.predict_proba(Pool(X_cb, cat_features=cb_cats))[:, 1]
    w_lgbm = float(ens_cfg["w_lgbm"])
    p_ens_raw = _blend_raw_prob(p_lgbm_raw, p_cb_raw, w_lgbm)

    pred_df = build_race_prediction_frame(feat_up, p_ens_raw, ens_cfg["model_version"])
    pred_df["ai_win_prob"] = ens_calibrator.predict(pred_df["ai_win_prob_raw"].to_numpy(), pred_df["race_key"].to_numpy())
    pred_df["calibration_version"] = ens_cfg["model_version"]
    pred_df["ai_win_rank"] = (
        pred_df.groupby("race_key", sort=False)["ai_win_prob"]
        .rank(ascending=False, method="first")
        .astype("int16")
    )
    top_p = pred_df.groupby("race_key", sort=False)["ai_win_prob"].transform("max")
    pred_df["ai_prob_diff_from_top"] = (top_p - pred_df["ai_win_prob"]).astype("float32")
    pred_df = pred_df.merge(
        feat_up[["id", "orig_id", "orig_race_id", "orig_horse_number", "is_pre_draw", "race_date", "has_market_odds"]],
        on="id",
        how="left",
        validate="one_to_one",
    )
    pred_df = compute_expected_value_frame(pred_df)

    # Carry extra columns needed by build_race_upset_features via exact key join (never positional!)
    extra_cols = [
        col
        for col in (
            "venue", "surface", "race_class", "track_condition", "distance", "race_no",
            "month", "is_turf", "is_dirt", "is_jump", "is_named_race",
            "field_front_runner_count", "field_front_runner_ratio",
            "prev1_running_style", "prev_front_runner_flag", "prev1_pci", "prev1_rpci",
            "prev1_speed_index", "career_starts", "days_since_prev",
            "jockey_change_flag", "abs_distance_diff", "surface_change",
            "jockey_pit_win_rate", "sire_pit_win_rate", "body_weight_diff_abs",
        )
        if col not in pred_df.columns and col in feat_up.columns
    ]
    upset_in = pred_df.merge(feat_up[["id"] + extra_cols], on="id", how="left", validate="one_to_one")

    race_feats = build_race_upset_features(upset_in, include_targets=False)
    race_meta_map = pred_df.groupby("race_key").agg(
        orig_race_id=("orig_race_id", "first"),
        race_date=("race_date", "first"),
        has_market_odds=("has_market_odds", "first"),
        is_pre_draw=("is_pre_draw", "any"),
        top_win_gap=("ai_top2_prob_gap", "first"),
    )
    race_feats = race_feats.merge(race_meta_map, on="race_key", how="left")

    # Load Phase 6 upset models & auto-dispatch full vs no_odds per race
    upset_meta = json.loads((UPSET_DIR / "upset_metadata.json").read_text(encoding="utf-8"))
    low_upper = float(upset_meta["tier_definition"]["low_upper"])
    high_lower = float(upset_meta["tier_definition"]["high_lower"])

    f1_full = lgb.Booster(model_file=str(UPSET_DIR / "fav1_loses_model.txt"))
    t3_full = lgb.Booster(model_file=str(UPSET_DIR / "upset_top3_model.txt"))
    f1_no = lgb.Booster(model_file=str(UPSET_DIR / "fav1_loses_no_odds_model.txt"))
    t3_no = lgb.Booster(model_file=str(UPSET_DIR / "upset_top3_no_odds_model.txt"))

    with (UPSET_DIR / "fav1_loses_calibrator.pkl").open("rb") as f:
        f1_cal = pickle.load(f)
    with (UPSET_DIR / "upset_top3_calibrator.pkl").open("rb") as f:
        t3_cal = pickle.load(f)
    with (UPSET_DIR / "fav1_loses_no_odds_calibrator.pkl").open("rb") as f:
        f1_no_cal = pickle.load(f)
    with (UPSET_DIR / "upset_top3_no_odds_calibrator.pkl").open("rb") as f:
        t3_no_cal = pickle.load(f)
    with (UPSET_DIR / "market_priors.pkl").open("rb") as f:
        mkt_priors = pickle.load(f)

    X_up_full, _ = prepare_upset_matrix(race_feats, UPSET_FEATURE_COLUMNS, upset_meta["categorical_vocab"])
    X_up_no, _ = prepare_upset_matrix(race_feats, UPSET_NO_ODDS_FEATURE_COLUMNS, upset_meta["categorical_vocab"])

    pm_f1 = _predict_market_prior(
        mkt_priors["fav1_loses"]["lr"], mkt_priors["fav1_loses"]["median"], race_feats, mkt_priors["fav1_loses"]["feature"]
    )
    pm_t3 = _predict_market_prior(
        mkt_priors["upset_top3"]["lr"], mkt_priors["upset_top3"]["median"], race_feats, mkt_priors["upset_top3"]["feature"]
    )
    # Note: LightGBM Booster.predict(..., raw_score=True) returns raw margin over init_score
    p_f1_full = f1_cal.predict(_expit(_logit(pm_f1) + f1_full.predict(X_up_full, raw_score=True)))
    p_t3_full = t3_cal.predict(_expit(_logit(pm_t3) + t3_full.predict(X_up_full, raw_score=True)))

    p_f1_no = f1_no_cal.predict(f1_no.predict(X_up_no))
    p_t3_no = t3_no_cal.predict(t3_no.predict(X_up_no))

    use_full = (
        race_feats["has_market_odds"].fillna(False).to_numpy(dtype=bool)
        & race_feats["market_fav1_raw_prob"].notna().to_numpy(dtype=bool)
        & race_feats["market_top3_prob_sum"].notna().to_numpy(dtype=bool)
    )
    prob_f1 = np.where(use_full, p_f1_full, p_f1_no)
    prob_t3 = np.where(use_full, p_t3_full, p_t3_no)
    upset_scores = compute_upset_score(prob_f1, prob_t3)
    upset_tiers = assign_upset_tier(upset_scores, low_upper, high_lower)

    now_jst = datetime.now(JST)
    now_iso = now_jst.isoformat()
    race_lock_meta_by_id: dict[str, dict[str, Any]] = {}
    for row_u in upcoming_rows:
        rid_u = str(row_u.get("race_id") or "")
        if not rid_u:
            continue
        has_pay_u = bool(row_u.get("payouts"))
        prev_info = race_lock_meta_by_id.get(rid_u)
        if prev_info is None:
            past_lock, cutoff_dt = is_race_past_lock_cutoff(
                rid_u, str(row_u.get("race_label") or ""), has_payouts=has_pay_u, now_jst=now_jst
            )
            cutoff_iso = cutoff_dt.isoformat() if cutoff_dt is not None else None
            race_lock_meta_by_id[rid_u] = {
                "locked": past_lock,
                "lockCutoffAt": cutoff_iso,
                "lockedAt": (cutoff_iso or now_iso) if past_lock else None,
                "updatedAt": now_iso,
            }
        elif has_pay_u and not prev_info["locked"]:
            prev_info["locked"] = True
            prev_info["lockedAt"] = prev_info["lockCutoffAt"] or now_iso

    # Build per-race training benchmark badges & viewpoint flags (no emojis!)
    training_meta_by_race: dict[str, dict[str, Any]] = {}
    training_meta_by_name_race: dict[str, dict[str, Any]] = {}
    overseas_by_race: dict[str, list[int]] = {}
    overseas_names_by_race: dict[str, list[str]] = {}
    maiden_trap_by_race: dict[str, list[int]] = {}
    maiden_trap_names_by_race: dict[str, list[str]] = {}
    streak4_by_race: dict[str, list[int]] = {}
    streak4_names_by_race: dict[str, list[str]] = {}

    # Strict PIT custom speed index (csi15_avg3) & within-race relative rank for 4th treasure filter
    pit_csi_by_race: dict[str, dict[str, dict[str, Any]]] = {}
    pit_csi_names_by_race: dict[str, dict[str, dict[str, Any]]] = {}
    try:
        _, pit_csi_hist = compute_pit_csi_history(hist_prior)
        for rk_g, grp in feat_up.groupby("race_key", sort=False):
            rk_str_g = str(rk_g)
            r_date_g = str(grp["date"].iloc[0])[:10]
            scored_g: list[tuple[int, str, float, float]] = []
            for _, fh_g in grp.iterrows():
                h_orig = str(fh_g.get("horse") or "").strip()
                h_norm = norm_horse_name(h_orig)
                h_no = int(pd.to_numeric(fh_g.get("orig_horse_number"), errors="coerce") or 0)
                hist_list = pit_csi_hist.get(h_norm)
                if not hist_list:
                    continue
                prior_vals = [x[2] for x in hist_list if x[0] < r_date_g and np.isfinite(x[2])]
                if not prior_vals:
                    continue
                prev1 = round(float(prior_vals[-1]), 1)
                l3 = prior_vals[-3:]
                avg3 = round(float(sum(l3) / len(l3)), 1)
                scored_g.append((h_no, h_orig, avg3, prev1))
            scored_g.sort(key=lambda item: (-item[2], item[0], item[1]))
            cur_rk = 0
            prev_v = None
            for idx_g, (h_no, h_orig, avg3, prev1) in enumerate(scored_g):
                if avg3 != prev_v:
                    cur_rk = idx_g + 1
                    prev_v = avg3
                entry_obj = {"avg3": avg3, "prev1": prev1, "rank": cur_rk}
                if h_no > 0:
                    pit_csi_by_race.setdefault(rk_str_g, {})[str(h_no)] = entry_obj
                if h_orig:
                    pit_csi_names_by_race.setdefault(rk_str_g, {})[h_orig] = entry_obj
    except Exception as exc:
        print(f"  [WARN] PIT csi15_avg3 computation skipped: {exc}")
    for _, fh in feat_up.iterrows():
        rk_val = str(fh["race_key"])
        orig_hno_val = int(pd.to_numeric(fh.get("orig_horse_number"), errors="coerce") or 0)
        hname_val = str(fh.get("horse") or "").strip()
        z_val = fh.get("train_bench_zscore")
        ct_val = str(fh.get("train_course_type") or "欠損")
        if pd.notna(z_val) and np.isfinite(float(z_val)) and ct_val != "欠損" and "_" in ct_val:
            loc_s, crs_s = ct_val.split("_", 1)
            wo_mock = {
                "location": loc_s,
                "course": crs_s,
                "date": str(fh["date"]),
                "t6f": float(fh["train_6f_time"]) if pd.notna(fh.get("train_6f_time")) else None,
                "t4f": float(fh["train_4f_time"]) if pd.notna(fh.get("train_4f_time")) else None,
                "t1f": float(fh["train_1f_time"]) if pd.notna(fh.get("train_1f_time")) else None,
            }
            comp_mock = {
                "t4f_diff": float(fh["train_4f_diff_vs_bench"]) if pd.notna(fh.get("train_4f_diff_vs_bench")) else float("nan"),
                "t1f_diff": float(fh["train_1f_diff_vs_bench"]) if pd.notna(fh.get("train_1f_diff_vs_bench")) else float("nan"),
                "zscore": float(z_val),
                "accel_lap": float(fh["train_accel_lap"]) if pd.notna(fh.get("train_accel_lap")) else float("nan"),
            }
            badge = evaluate_training_badge(wo_mock, comp_mock, str(fh.get("race_class") or ""))
            if badge:
                if orig_hno_val > 0:
                    training_meta_by_race.setdefault(rk_val, {})[str(orig_hno_val)] = badge
                if hname_val:
                    training_meta_by_name_race.setdefault(rk_val, {})[hname_val] = badge
        if int(fh.get("is_return_from_overseas") or 0) == 1:
            if orig_hno_val > 0:
                overseas_by_race.setdefault(rk_val, []).append(orig_hno_val)
            if hname_val:
                overseas_names_by_race.setdefault(rk_val, []).append(hname_val)
        if int(fh.get("is_maiden_career1") or 0) == 1 and float(fh.get("maiden_c1_overrated_risk") or 0.0) >= 3.0:
            if orig_hno_val > 0:
                maiden_trap_by_race.setdefault(rk_val, []).append(orig_hno_val)
            if hname_val:
                maiden_trap_names_by_race.setdefault(rk_val, []).append(hname_val)
        if int(fh.get("ride_streak_ge4_flag") or 0) == 1:
            if orig_hno_val > 0:
                streak4_by_race.setdefault(rk_val, []).append(orig_hno_val)
            if hname_val:
                streak4_names_by_race.setdefault(rk_val, []).append(hname_val)

    race_records: list[dict[str, Any]] = []
    for i, r in race_feats.iterrows():
        rk_str = str(r["race_key"])
        orig_rid = str(r["orig_race_id"])
        is_pre_race = bool(r.get("is_pre_draw"))
        lock_info = race_lock_meta_by_id.get(
            orig_rid,
            {"locked": False, "lockCutoffAt": None, "lockedAt": None, "updatedAt": now_iso},
        )
        # 枠順確定前（仮データ）は絶対に確定ロック対象にしない
        effective_locked = False if is_pre_race else bool(lock_info["locked"])
        effective_locked_at = None if is_pre_race else lock_info["lockedAt"]
        race_records.append(
            {
                "race_id": orig_rid,
                "race_key": rk_str,
                "race_date": str(r["race_date"]),
                "venue": str(r["venue"]),
                "race_no": int(r["race_no"]),
                "model_version": ens_cfg["model_version"],
                "upset_model_version": upset_meta["upset_model_version"] if use_full[i] else f"{upset_meta['upset_model_version']}_no_odds",
                "prob_fav1_loses": round(float(prob_f1[i]), 6),
                "prob_upset_top3": round(float(prob_t3[i]), 6),
                "upset_score": round(float(upset_scores[i]), 3),
                "upset_tier": str(upset_tiers[i]),
                "race_uncertainty": round(float(r["ai_prob_norm_entropy"]), 6),
                "has_market_odds": bool(use_full[i]),
                "top_win_gap": round(float(r["top_win_gap"]), 6) if pd.notna(r["top_win_gap"]) else 0.0,
                "horse_count": int(r["actual_field_size"]),
                "metadata": {
                    "preDraw": is_pre_race,
                    "ai_top1_prob": round(float(r["ai_top1_prob"]), 6),
                    "ai_top2_prob": round(float(r["ai_top2_prob"]), 6) if pd.notna(r["ai_top2_prob"]) else None,
                    "ai_effective_contenders": round(float(r["ai_effective_contenders"]), 3),
                    "pace_pressure_index": round(float(r["pace_pressure_index"]), 4),
                    "ai_market_top1_match": bool(r["ai_market_top1_match"] == 1) if pd.notna(r["ai_market_top1_match"]) else None,
                    "trainingByHorse": training_meta_by_race.get(rk_str, {}),
                    "trainingByHorseName": training_meta_by_name_race.get(rk_str, {}),
                    "overseasReturnHorses": overseas_by_race.get(rk_str, []),
                    "overseasReturnHorseNames": overseas_names_by_race.get(rk_str, []),
                    "maidenTrapHorses": maiden_trap_by_race.get(rk_str, []),
                    "maidenTrapHorseNames": maiden_trap_names_by_race.get(rk_str, []),
                    "rideStreak4Horses": streak4_by_race.get(rk_str, []),
                    "rideStreak4HorseNames": streak4_names_by_race.get(rk_str, []),
                    "pitSpeedIndexByHorse": pit_csi_by_race.get(rk_str, {}),
                    "pitSpeedIndexByHorseName": pit_csi_names_by_race.get(rk_str, {}),
                    "locked": effective_locked,
                    "lockCutoffAt": lock_info["lockCutoffAt"],
                    "lockedAt": effective_locked_at,
                    "updatedAt": lock_info["updatedAt"],
                },
                "predicted_at": now_iso,
            }
        )

    def _opt_float(v: Any, digits: int = 6) -> float | None:
        if v is None or pd.isna(v) or not np.isfinite(float(v)):
            return None
        return round(float(v), digits)

    def _opt_int(v: Any) -> int | None:
        if v is None or pd.isna(v) or not np.isfinite(float(v)):
            return None
        return int(v)

    horse_records: list[dict[str, Any]] = []
    for _, h in pred_df.iterrows():
        horse_records.append(
            {
                "id": str(h["orig_id"]),
                "race_id": str(h["orig_race_id"]),
                "race_key": str(h["race_key"]),
                "race_date": str(h["race_date"]),
                "horse_number": int(pd.to_numeric(h.get("orig_horse_number"), errors="coerce") or 0),
                "horse": str(h["horse"]),
                "is_scratched": False,
                "model_version": str(h["model_version"]),
                "calibration_version": str(h["calibration_version"]),
                "ai_win_prob": round(float(h["ai_win_prob"]), 6),
                "ai_win_prob_raw": round(float(h["ai_win_prob_raw"]), 6),
                "ai_win_rank": int(h["ai_win_rank"]),
                "ai_top2_prob_gap": _opt_float(h["ai_top2_prob_gap"], 6),
                "ai_prob_diff_from_top": _opt_float(h["ai_prob_diff_from_top"], 6),
                "ai_prediction_confidence": _opt_float(h["ai_prediction_confidence"], 6),
                "suitei_base_score": _opt_float(h["suitei_pit_base_score"], 2),
                "win_odds": _opt_float(h["win_odds_clean"], 1),
                "market_implied_prob": _opt_float(h["market_implied_prob"], 6),
                "market_implied_prob_norm": _opt_float(h["market_implied_prob_norm"], 6),
                "expected_roi": _opt_float(h["expected_roi"], 2),
                "expected_edge": _opt_float(h["expected_edge"], 6),
                "prob_edge": _opt_float(h["prob_edge"], 6),
                "ai_ev_rank": _opt_int(h["ai_ev_rank"]),
                "ev_computable": bool(h["ev_computable"]),
                "predicted_at": now_iso,
            }
        )

    # Also append scratched horses explicitly with 0 win prob & non-computable EV
    scratched_rows = [r for r in upcoming_rows if bool(r.get("is_scratched"))]
    for s in scratched_rows:
        rid = str(s["race_id"])
        rdate = rid.split("|")[0]
        venue = str(s["venue"])
        vcode = VENUE_TO_CODE.get(venue, "00")
        rno = int(s["race_no"])
        race_key = f"{rdate.replace('-', '')}-{vcode}-{rno:02d}"
        horse_records.append(
            {
                "id": str(s["id"]),
                "race_id": rid,
                "race_key": race_key,
                "race_date": rdate,
                "horse_number": int(pd.to_numeric(s.get("horse_number"), errors="coerce") or 0),
                "horse": str(s["horse"]),
                "is_scratched": True,
                "model_version": ens_cfg["model_version"],
                "calibration_version": ens_cfg["model_version"],
                "ai_win_prob": 0.0,
                "ai_win_prob_raw": 0.0,
                "ai_win_rank": None,
                "ai_top2_prob_gap": None,
                "ai_prob_diff_from_top": None,
                "ai_prediction_confidence": None,
                "suitei_base_score": None,
                "win_odds": None,
                "market_implied_prob": None,
                "market_implied_prob_norm": None,
                "expected_roi": None,
                "expected_edge": None,
                "prob_edge": None,
                "ai_ev_rank": None,
                "ev_computable": False,
                "predicted_at": now_iso,
            }
        )

    model_runs = build_model_runs_records()
    return {
        "generated_at": now_iso,
        "elapsed_sec": round(time.time() - t0, 2),
        "models": model_runs,
        "races": race_records,
        "horses": horse_records,
    }


def build_model_runs_records() -> list[dict[str, Any]]:
    """Build normalized ai_model_runs registry records from Phase 3-7 metadata."""
    lgbm_meta = json.loads((LGBM_DIR / "metadata.json").read_text(encoding="utf-8"))
    cb_meta = json.loads((CB_DIR / "metadata.json").read_text(encoding="utf-8"))
    p7 = json.loads(PHASE7_REPORT_PATH.read_text(encoding="utf-8"))
    upset_meta = json.loads((UPSET_DIR / "upset_metadata.json").read_text(encoding="utf-8"))
    adopted = p7["adopted_model"]
    splits = lgbm_meta["splits"]

    return [
        {
            "model_version": "ensemble_lgbm_cb_v1",
            "algorithm": "Ensemble(LightGBM+CatBoost)",
            "role": "win_probability",
            "is_active": adopted == "ensemble_lgbm_cb_v1",
            "feature_version": lgbm_meta["feature_version"],
            "calibration_version": "ensemble_calibrator_v1",
            "training_started_at": lgbm_meta["started_at"],
            "training_completed_at": p7["generated_at_utc"],
            "train_date_min": splits["train"]["date_min"],
            "train_date_max": splits["train"]["date_max"],
            "valid_date_min": splits["valid"]["date_min"],
            "valid_date_max": splits["valid"]["date_max"],
            "calib_date_min": splits["calib"]["date_min"],
            "calib_date_max": splits["calib"]["date_max"],
            "test_date_min": splits["test"]["date_min"],
            "test_date_max": splits["test"]["date_max"],
            "metrics": p7["comparison"]["test"]["ensemble_lgbm_cb_v1"],
            "config": {
                "w_lgbm": p7["calib_selected_w_lgbm"],
                "temperature": p7["ensemble_temperature"],
                "adoption_reason": p7["adoption_reason"],
            },
        },
        {
            "model_version": "lgbm_win_v1",
            "algorithm": "LightGBM",
            "role": "win_probability",
            "is_active": adopted == "lgbm_win_v1",
            "feature_version": lgbm_meta["feature_version"],
            "calibration_version": "calibrator_v1",
            "training_started_at": lgbm_meta["started_at"],
            "training_completed_at": lgbm_meta["completed_at"],
            "train_date_min": splits["train"]["date_min"],
            "train_date_max": splits["train"]["date_max"],
            "valid_date_min": splits["valid"]["date_min"],
            "valid_date_max": splits["valid"]["date_max"],
            "calib_date_min": splits["calib"]["date_min"],
            "calib_date_max": splits["calib"]["date_max"],
            "test_date_min": splits["test"]["date_min"],
            "test_date_max": splits["test"]["date_max"],
            "metrics": p7["comparison"]["test"]["lgbm_win_v1"],
            "config": {"best_iteration": lgbm_meta["best_iteration"]},
        },
        {
            "model_version": "catboost_win_v1",
            "algorithm": "CatBoost",
            "role": "win_probability",
            "is_active": adopted == "catboost_win_v1",
            "feature_version": cb_meta["feature_version"],
            "calibration_version": cb_meta["calibration_version"],
            "training_started_at": cb_meta["started_at"],
            "training_completed_at": cb_meta["completed_at"],
            "train_date_min": splits["train"]["date_min"],
            "train_date_max": splits["train"]["date_max"],
            "valid_date_min": splits["valid"]["date_min"],
            "valid_date_max": splits["valid"]["date_max"],
            "calib_date_min": splits["calib"]["date_min"],
            "calib_date_max": splits["calib"]["date_max"],
            "test_date_min": splits["test"]["date_min"],
            "test_date_max": splits["test"]["date_max"],
            "metrics": p7["comparison"]["test"]["catboost_win_v1"],
            "config": {
                "best_iteration": cb_meta["best_iteration"],
                "temperature": cb_meta["calibrator_temperature"],
            },
        },
        {
            "model_version": upset_meta["upset_model_version"],
            "algorithm": "ResidualLightGBM(MarketPrior+Structure)",
            "role": "upset_prediction",
            "is_active": True,
            "feature_version": "upset_features_v1",
            "calibration_version": "upset_calibrator_v1",
            "training_started_at": upset_meta["started_at_utc"],
            "training_completed_at": upset_meta["completed_at_utc"],
            "train_date_min": splits["train"]["date_min"],
            "train_date_max": splits["train"]["date_max"],
            "valid_date_min": splits["valid"]["date_min"],
            "valid_date_max": splits["valid"]["date_max"],
            "calib_date_min": splits["calib"]["date_min"],
            "calib_date_max": splits["calib"]["date_max"],
            "test_date_min": splits["test"]["date_min"],
            "test_date_max": splits["test"]["date_max"],
            "metrics": {
                "fav1_loses_test": upset_meta["fav1_loses"]["metrics"]["test_calibrated"],
                "upset_top3_test": upset_meta["upset_top3"]["metrics"]["test_calibrated"],
                "tier_evaluation_test": upset_meta["tier_evaluation"]["test"],
            },
            "config": upset_meta["tier_definition"],
        },
    ]


def _upsert_supabase_table(
    env: dict[str, str],
    table: str,
    rows: list[dict[str, Any]],
    on_conflict: str,
    chunk_size: int = 150,
    timeout: int = 180,
    max_retries: int = 5,
) -> tuple[bool, str]:
    if not rows:
        return True, "0 rows"
    url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    endpoint = f"{url}/rest/v1/{table}?on_conflict={urllib.parse.quote(on_conflict)}"
    for i in range(0, len(rows), chunk_size):
        batch = rows[i : i + chunk_size]
        payload_bytes = json.dumps(batch, ensure_ascii=False).encode("utf-8")
        last_err: str | None = None
        for attempt in range(1, max_retries + 1):
            req = urllib.request.Request(
                endpoint,
                data=payload_bytes,
                method="POST",
                headers={
                    "apikey": key,
                    "Authorization": f"Bearer {key}",
                    "Content-Type": "application/json",
                    "Prefer": "resolution=merge-duplicates,return=minimal",
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=timeout):
                    last_err = None
                    break
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", errors="ignore")
                if (e.code in {408, 429} or e.code >= 500) and attempt < max_retries:
                    last_err = f"HTTP {e.code}: {body}"
                    time.sleep(min(16, 2 ** attempt))
                    continue
                return False, f"HTTP {e.code}: {body}"
            except (
                TimeoutError,
                urllib.error.URLError,
                ConnectionError,
                socket.gaierror,
                http.client.HTTPException,
                OSError,
            ) as e:
                last_err = f"{type(e).__name__}: {e}"
                if attempt < max_retries:
                    time.sleep(min(16, 2 ** attempt))
                    continue
        if last_err is not None:
            return False, last_err
    return True, f"upserted {len(rows)} rows"


def fetch_existing_ai_race_predictions(
    env: dict[str, str],
    race_dates: list[str],
) -> dict[str, dict[str, Any]]:
    """Fetch existing ai_race_predictions metadata so locked/past-cutoff races are never overwritten."""
    if not race_dates:
        return {}
    url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    existing: dict[str, dict[str, Any]] = {}
    for d in sorted(set(race_dates)):
        endpoint = (
            f"{url}/rest/v1/ai_race_predictions"
            f"?select=race_id,predicted_at,metadata&race_date=eq.{urllib.parse.quote(d)}&limit=200"
        )
        req = urllib.request.Request(
            endpoint,
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                rows = json.loads(resp.read().decode("utf-8"))
        except Exception:
            continue
        if isinstance(rows, list):
            for row in rows:
                rid = str(row.get("race_id") or "")
                if rid:
                    existing[rid] = row
    return existing


def _patch_race_lock_metadata(
    env: dict[str, str],
    race_id: str,
    metadata: dict[str, Any],
    timeout: int = 30,
) -> bool:
    """Stamp locked=True on an existing ai_race_predictions row without changing any predictions."""
    url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    endpoint = f"{url}/rest/v1/ai_race_predictions?race_id=eq.{urllib.parse.quote(race_id)}"
    req = urllib.request.Request(
        endpoint,
        data=json.dumps({"metadata": metadata}, ensure_ascii=False).encode("utf-8"),
        method="PATCH",
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout):
            return True
    except Exception:
        return False


def partition_locked_predictions(
    payload: dict[str, Any],
    existing_by_race: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[tuple[str, dict[str, Any]]], list[str]]:
    """Split payload into:
    - races_to_upsert: unlocked races (or first-time insert when no DB row exists yet)
    - horses_to_upsert: horses belonging ONLY to races_to_upsert
    - lock_patches: existing DB races that just crossed lock cutoff -> stamp locked=True without changing numbers
    - skipped_locked_ids: races already locked in DB (never touched)
    """
    races_to_upsert: list[dict[str, Any]] = []
    upsert_race_ids: set[str] = set()
    lock_patches: list[tuple[str, dict[str, Any]]] = []
    skipped_locked_ids: list[str] = []

    for race in payload.get("races", []):
        rid = str(race.get("race_id") or "")
        meta = dict(race.get("metadata") or {})
        past_cutoff = bool(meta.get("locked"))
        prev = existing_by_race.get(rid)
        prev_meta = dict(prev.get("metadata") or {}) if prev and isinstance(prev.get("metadata"), dict) else {}

        if prev_meta.get("locked") is True:
            skipped_locked_ids.append(rid)
            continue

        if past_cutoff and prev is not None:
            # Preserve existing pre-cutoff AI numbers 100%, only flip locked=True in metadata
            prev_ts = prev_meta.get("updatedAt") or prev.get("predicted_at")
            cutoff_iso = meta.get("lockCutoffAt")
            locked_at = cutoff_iso
            if prev_ts and cutoff_iso:
                try:
                    if datetime.fromisoformat(str(prev_ts).replace("Z", "+00:00")) <= datetime.fromisoformat(
                        str(cutoff_iso).replace("Z", "+00:00")
                    ):
                        locked_at = str(prev_ts)
                except ValueError:
                    pass
            elif prev_ts:
                locked_at = str(prev_ts)
            patched_meta = dict(prev_meta)
            patched_meta["locked"] = True
            if cutoff_iso:
                patched_meta["lockCutoffAt"] = cutoff_iso
            if locked_at:
                patched_meta["lockedAt"] = locked_at
            lock_patches.append((rid, patched_meta))
            continue

        races_to_upsert.append(race)
        upsert_race_ids.add(rid)

    horses_to_upsert = [
        h for h in payload.get("horses", []) if str(h.get("race_id") or "") in upsert_race_ids
    ]
    return races_to_upsert, horses_to_upsert, lock_patches, skipped_locked_ids


def preserve_locked_races_in_payload(
    payload: dict[str, Any],
    existing_local: dict[str, Any] | None,
    protected_race_ids: set[str] | None = None,
    lock_patches: list[tuple[str, dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Protect locked races when writing local JSON cache so post-cutoff runs never overwrite locked numbers."""
    if not existing_local or not isinstance(existing_local, dict):
        return payload

    prev_races_by_id: dict[str, dict[str, Any]] = {}
    for r in existing_local.get("races", []):
        if isinstance(r, dict) and r.get("race_id"):
            prev_races_by_id[str(r["race_id"])] = r

    prev_horses_by_race: dict[str, list[dict[str, Any]]] = {}
    for h in existing_local.get("horses", []):
        if isinstance(h, dict) and h.get("race_id"):
            prev_horses_by_race.setdefault(str(h["race_id"]), []).append(h)

    patch_map = {rid: meta for rid, meta in (lock_patches or [])}
    keep_ids: set[str] = set(protected_race_ids or set()) | set(patch_map.keys())
    for rid, prev_race in prev_races_by_id.items():
        prev_meta = prev_race.get("metadata") if isinstance(prev_race.get("metadata"), dict) else {}
        if prev_meta.get("locked") is True:
            keep_ids.add(rid)

    merged_races: list[dict[str, Any]] = []
    preserved_ids: set[str] = set()
    for race in payload.get("races", []):
        rid = str(race.get("race_id") or "")
        if rid in keep_ids and rid in prev_races_by_id:
            kept_race = dict(prev_races_by_id[rid])
            if rid in patch_map:
                kept_race["metadata"] = dict(patch_map[rid])
            merged_races.append(kept_race)
            preserved_ids.add(rid)
        else:
            merged_races.append(race)

    merged_horses: list[dict[str, Any]] = []
    seen_preserved_horses: set[str] = set()
    for horse in payload.get("horses", []):
        rid = str(horse.get("race_id") or "")
        if rid in preserved_ids and rid in prev_horses_by_race:
            if rid not in seen_preserved_horses:
                merged_horses.extend(prev_horses_by_race[rid])
                seen_preserved_horses.add(rid)
            continue
        merged_horses.append(horse)

    return {
        **payload,
        "races": merged_races,
        "horses": merged_horses,
    }


def sync_predictions_to_supabase(
    payload: dict[str, Any],
    env: dict[str, str],
    existing_by_race: dict[str, dict[str, Any]] | None = None,
) -> dict[str, str]:
    results: dict[str, str] = {}
    ok_m, msg_m = _upsert_supabase_table(
        env, "ai_model_runs", payload["models"], "model_version", chunk_size=100
    )
    results["ai_model_runs"] = msg_m if ok_m else f"SKIPPED ({msg_m})"

    race_dates = [str(r.get("race_date") or "") for r in payload.get("races", []) if r.get("race_date")]
    existing = existing_by_race if existing_by_race is not None else fetch_existing_ai_race_predictions(env, race_dates)
    races_to_upsert, horses_to_upsert, lock_patches, skipped_locked = partition_locked_predictions(
        payload, existing
    )

    newly_locked = 0
    for rid, patched_meta in lock_patches:
        if _patch_race_lock_metadata(env, rid, patched_meta):
            newly_locked += 1

    # 木曜の枠順未確定仮行（horse_number=0）が金曜の枠順確定後に残って二重化しないよう、更新対象レースの仮行を先に削除
    upsert_rids = sorted({str(r.get("race_id") or "") for r in races_to_upsert if r.get("race_id")})
    if upsert_rids:
        url_base = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
        key_srv = env["SUPABASE_SERVICE_ROLE_KEY"]
        for offset in range(0, len(upsert_rids), 25):
            chunk = upsert_rids[offset : offset + 25]
            quoted = ",".join(urllib.parse.quote(r, safe="|") for r in chunk)
            del_req = urllib.request.Request(
                f"{url_base}/rest/v1/ai_horse_predictions?race_id=in.({quoted})&horse_number=eq.0",
                headers={
                    "apikey": key_srv,
                    "Authorization": f"Bearer {key_srv}",
                    "Prefer": "return=minimal",
                },
                method="DELETE",
            )
            try:
                with urllib.request.urlopen(del_req, timeout=30):
                    pass
            except Exception:
                pass

    ok_r, msg_r = _upsert_supabase_table(
        env, "ai_race_predictions", races_to_upsert, "race_id", chunk_size=40
    )
    ok_h, msg_h = _upsert_supabase_table(
        env, "ai_horse_predictions", horses_to_upsert, "id", chunk_size=200
    )
    lock_note = f" (locked_protected={len(skipped_locked)}, newly_locked={newly_locked})"
    results["ai_race_predictions"] = (msg_r + lock_note) if ok_r else f"SKIPPED ({msg_r})"
    results["ai_horse_predictions"] = (msg_h + lock_note) if ok_h else f"SKIPPED ({msg_h})"
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Suitei AI prediction pipeline on upcoming_races.")
    parser.add_argument("--from", dest="date_from", default=None, help="Filter upcoming date >= YYYY-MM-DD")
    parser.add_argument("--to", dest="date_to", default=None, help="Filter upcoming date <= YYYY-MM-DD")
    parser.add_argument("--no-supabase", action="store_true", help="Skip Supabase upload (save local JSON only)")
    args = parser.parse_args()

    env = load_env_local()
    if "NEXT_PUBLIC_SUPABASE_URL" not in env or "SUPABASE_SERVICE_ROLE_KEY" not in env:
        raise RuntimeError(".env.local に NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY が必要です。")

    upcoming = fetch_upcoming_races_from_supabase(env, date_from=args.date_from, date_to=args.date_to)
    print(f"Fetched {len(upcoming)} upcoming_races rows from Supabase.")
    if not upcoming:
        print("No active upcoming_races found.")
        return 0

    existing_local: dict[str, Any] | None = None
    if LATEST_OUTPUT_PATH.exists():
        try:
            existing_local = json.loads(LATEST_OUTPUT_PATH.read_text(encoding="utf-8"))
        except Exception:
            existing_local = None

    payload = predict_upcoming_races(upcoming)
    protected_ids: set[str] = set()
    lock_patches: list[tuple[str, dict[str, Any]]] = []
    existing_db: dict[str, dict[str, Any]] | None = None

    if not args.no_supabase:
        race_dates = [str(r.get("race_date") or "") for r in payload.get("races", []) if r.get("race_date")]
        existing_db = fetch_existing_ai_race_predictions(env, race_dates)
        _, _, lock_patches, skipped_locked = partition_locked_predictions(payload, existing_db)
        protected_ids.update(skipped_locked)

    safe_local_payload = preserve_locked_races_in_payload(
        payload,
        existing_local,
        protected_race_ids=protected_ids,
        lock_patches=lock_patches,
    )
    LATEST_OUTPUT_PATH.write_text(json.dumps(safe_local_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"Predicted {len(safe_local_payload['races'])} races / {len(safe_local_payload['horses'])} horses "
        f"in {payload['elapsed_sec']}s -> {LATEST_OUTPUT_PATH}"
    )

    if not args.no_supabase:
        sync_res = sync_predictions_to_supabase(payload, env, existing_by_race=existing_db)
        for tbl, status in sync_res.items():
            print(f"  Supabase {tbl}: {status}")
            if "PGRST205" in status or "Could not find the table" in status:
                print("  -> Notice: Please run supabase/ai_predictions.sql in Supabase SQL Editor to enable DB persistence.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
