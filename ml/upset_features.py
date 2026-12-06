"""Phase 6: Race-level feature engineering & OOF horse win-probability generator.

Produces leak-free race-level features for the AI Upset Prediction Engine:
1. Horse-model capability gaps & concentration (top1-top4 prob gaps, entropy,
   Herfindahl, effective contenders, pre-norm logit spread).
2. Market reliability & AI-vs-market divergence (when pre-race popularity /
   win odds exist; cleanly NaN when market data is absent).
3. Race conditions, field size, pace/running-style pressure, and aptitude
   dispersion (speed index std, suitei score spread, layoff/change ratios).

Also caches 5-fold GroupKFold OOF LightGBM win probabilities on the Train split
(<=2023-12-31) so Phase 6 trains exclusively on out-of-sample horse predictions.
"""

from __future__ import annotations

import pickle
import sys
import time
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from calibrator_model import RaceCalibrator, clip_prob, logit_prob  # noqa: E402
from splits import SplitBoundaries, make_time_splits  # noqa: E402
from train_lgbm import ALL_MISSING_IN_HISTORY, prepare_matrix  # noqa: E402

DATA_PATH = ML_DIR / "data" / "dataset.parquet"
ARTIFACT_DIR = ML_DIR / "artifacts" / "lgbm_win_v1"
TRAIN_OOF_PATH = ARTIFACT_DIR / "preds_train_oof.parquet"
RACE_DATASET_PATH = ML_DIR / "data" / "race_upset_dataset.parquet"
CALIBRATOR_PATH = ARTIFACT_DIR / "calibrator_v1.pkl"

UPSET_CATEGORICAL_FEATURES: tuple[str, ...] = (
    "venue",
    "surface",
    "race_class",
    "track_condition",
)

# Pure race + horse-AI + pace + aptitude features (usable even before odds open)
UPSET_NO_ODDS_NUMERIC_FEATURES: tuple[str, ...] = (
    # Field & race conditions
    "actual_field_size",
    "distance",
    "race_no",
    "month",
    "is_turf",
    "is_dirt",
    "is_jump",
    "is_named_race",
    # AI win probability distribution & capability gaps
    "ai_top1_prob",
    "ai_top2_prob",
    "ai_top3_prob",
    "ai_top4_prob",
    "ai_top2_prob_sum",
    "ai_top3_prob_sum",
    "ai_top5_prob_sum",
    "ai_top1_top2_gap",
    "ai_top1_top3_gap",
    "ai_top2_top3_gap",
    "ai_top1_median_gap",
    "ai_top1_to_top2_ratio",
    "ai_top1_to_uniform_ratio",
    "ai_prob_entropy",
    "ai_prob_norm_entropy",
    "ai_prob_herfindahl",
    "ai_effective_contenders",
    "ai_prob_cv",
    "ai_prob_top1_confidence",
    # Raw pre-normalization confidence & logit spread
    "ai_raw_prob_max",
    "ai_raw_prob_top1_top2_gap",
    "ai_raw_prob_sum",
    "ai_raw_prob_std",
    "ai_raw_logit_max",
    "ai_raw_logit_std",
    "ai_raw_logit_top1_top2_gap",
    # Pace & running-style distribution
    "field_front_runner_count",
    "field_front_runner_ratio",
    "nige_count",
    "senko_count",
    "sashi_count",
    "oikomi_count",
    "nige_ratio",
    "pace_pressure_index",
    "front_runner_ai_prob_sum",
    "closer_ai_prob_sum",
    "prev1_pci_mean",
    "prev1_pci_std",
    "prev1_rpci_mean",
    # Aptitude, form & uncertainty / data-sparsity spread
    "suitei_score_max",
    "suitei_score_top1_top2_gap",
    "suitei_score_std",
    "prev1_speed_max",
    "prev1_speed_top1_top2_gap",
    "prev1_speed_std",
    "field_valid_speed_ratio",
    "career_starts_mean",
    "career_starts_std",
    "low_experience_ratio",
    "layoff_ratio",
    "jockey_change_ratio",
    "distance_change_ratio",
    "surface_change_ratio",
    "jockey_win_rate_max",
    "jockey_win_rate_std",
    "sire_win_rate_std",
    "body_weight_diff_abs_mean",
)

# Market reliability & AI-vs-market divergence features (NaN when odds/pop unavailable)
UPSET_MARKET_NUMERIC_FEATURES: tuple[str, ...] = (
    "market_valid_odds_ratio",
    "market_overround",
    "market_fav1_odds",
    "market_fav2_odds",
    "market_fav3_odds",
    "market_fav1_raw_prob",
    "market_fav1_prob",
    "market_top2_prob_sum",
    "market_top3_prob_sum",
    "market_fav1_fav2_odds_ratio",
    "market_fav3_fav4_odds_ratio",
    "market_prob_entropy",
    "market_prob_norm_entropy",
    "market_effective_contenders",
    # AI vs Market alignment & disagreement
    "ai_fav1_prob",
    "ai_fav1_rank",
    "ai_fav1_vs_ai_top1_gap",
    "ai_fav1_prob_diff",
    "ai_fav1_market_odds_ev",
    "ai_market_top3_prob_sum",
    "ai_outside_top3_prob_sum",
    "ai_market_top1_match",
    "ai_market_top3_overlap",
    "ai_market_l1_divergence",
    "ai_market_rank_corr",
    "ai_max_ev",
    "ai_ev_ge100_count",
    "ai_non_fav3_max_ev",
)

UPSET_NO_ODDS_FEATURE_COLUMNS: tuple[str, ...] = UPSET_CATEGORICAL_FEATURES + UPSET_NO_ODDS_NUMERIC_FEATURES
UPSET_NUMERIC_FEATURES: tuple[str, ...] = UPSET_NO_ODDS_NUMERIC_FEATURES + UPSET_MARKET_NUMERIC_FEATURES
UPSET_FEATURE_COLUMNS: tuple[str, ...] = UPSET_CATEGORICAL_FEATURES + UPSET_NUMERIC_FEATURES

FORBIDDEN_UPSET_LEAK_COLUMNS: frozenset[str] = frozenset(
    {
        "finish",
        "target_win",
        "target_place",
        "win_payout",
        "place_payout",
        "place_odds",
        "finish_time_sec",
        "first_3f",
        "last_3f",
        "lap_type",
        "pci",
        "pci3",
        "rpci",
        "running_style",
        "target_fav1_loses",
        "target_upset_top3",
        "winner_popularity",
        "winner_odds",
        "winner_payout",
    }
)


def _load_calibrator() -> RaceCalibrator:
    if not CALIBRATOR_PATH.exists():
        raise FileNotFoundError(f"calibrator_v1.pkl が見つかりません: {CALIBRATOR_PATH}")
    with CALIBRATOR_PATH.open("rb") as f:
        return pickle.load(f)


def generate_train_oof_probs(
    train_df: pd.DataFrame,
    n_splits: int = 5,
    force: bool = False,
) -> pd.DataFrame:
    """Compute leak-free 5-fold GroupKFold OOF raw probabilities on Train (<=2023)."""
    if TRAIN_OOF_PATH.exists() and not force:
        cached = pd.read_parquet(TRAIN_OOF_PATH)
        if len(cached) == len(train_df) and (cached["id"].to_numpy() == train_df["id"].to_numpy()).all():
            print(f"Using cached Train OOF probabilities: {TRAIN_OOF_PATH}")
            return cached

    print(f"Generating {n_splits}-fold GroupKFold OOF horse predictions for Train ({len(train_df):,} rows)...")
    t0 = time.time()
    gkf = GroupKFold(n_splits=n_splits)
    y_all = train_df["target_win"].to_numpy(dtype=np.int32)
    groups = train_df["race_key"].to_numpy()
    oof_raw = np.zeros(len(train_df), dtype=np.float64)

    for fold, (tr_idx, va_idx) in enumerate(gkf.split(train_df, y_all, groups), start=1):
        tr_sub = train_df.iloc[tr_idx]
        va_sub = train_df.iloc[va_idx]
        X_tr, cat_vocab = prepare_matrix(tr_sub)
        X_va, _ = prepare_matrix(va_sub, cat_vocab)
        y_tr = y_all[tr_idx]
        y_va = y_all[va_idx]

        model = lgb.LGBMClassifier(
            objective="binary",
            n_estimators=3000,
            learning_rate=0.03,
            num_leaves=63,
            max_depth=-1,
            min_child_samples=80,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.8,
            reg_alpha=1.0,
            reg_lambda=5.0,
            random_state=42 + fold,
            n_jobs=-1,
            verbose=-1,
        )
        model.fit(
            X_tr,
            y_tr,
            eval_set=[(X_va, y_va)],
            eval_metric="binary_logloss",
            callbacks=[lgb.early_stopping(stopping_rounds=100, verbose=False)],
        )
        oof_raw[va_idx] = model.predict_proba(X_va)[:, 1]
        print(f"  Fold {fold}/{n_splits}: best_iter={model.best_iteration_}")

    out = pd.DataFrame(
        {
            "id": train_df["id"].to_numpy(),
            "race_key": train_df["race_key"].to_numpy(),
            "ai_win_prob_raw": oof_raw,
        }
    )
    TRAIN_OOF_PATH.parent.mkdir(parents=True, exist_ok=True)
    out.to_parquet(TRAIN_OOF_PATH, index=False)
    print(f"Saved Train OOF probabilities in {time.time() - t0:.1f}s -> {TRAIN_OOF_PATH}")
    return out


def _attach_calibrated_probs(
    ds: pd.DataFrame,
    calibrator: RaceCalibrator,
    force_oof: bool = False,
) -> pd.DataFrame:
    """Attach strictly out-of-sample calibrated ai_win_prob & raw prob for every split."""
    splits = make_time_splits(ds, SplitBoundaries())

    train_oof = generate_train_oof_probs(splits["train"], force=force_oof)
    valid_preds = pd.read_parquet(ARTIFACT_DIR / "preds_valid.parquet", columns=["id", "ai_win_prob_raw"])
    calib_preds = pd.read_parquet(ARTIFACT_DIR / "preds_calib_calibrated.parquet", columns=["id", "ai_win_prob_raw", "ai_win_prob"])
    test_preds = pd.read_parquet(ARTIFACT_DIR / "preds_test_calibrated.parquet", columns=["id", "ai_win_prob_raw", "ai_win_prob"])

    train_cal = calibrator.predict(train_oof["ai_win_prob_raw"].to_numpy(), splits["train"]["race_key"])
    valid_cal = calibrator.predict(valid_preds["ai_win_prob_raw"].to_numpy(), splits["valid"]["race_key"])

    prob_pieces = [
        pd.DataFrame(
            {
                "id": splits["train"]["id"].to_numpy(),
                "ai_win_prob_raw": train_oof["ai_win_prob_raw"].to_numpy(dtype="float64"),
                "ai_win_prob": train_cal.astype("float64"),
                "split": "train",
            }
        ),
        pd.DataFrame(
            {
                "id": valid_preds["id"].to_numpy(),
                "ai_win_prob_raw": valid_preds["ai_win_prob_raw"].to_numpy(dtype="float64"),
                "ai_win_prob": valid_cal.astype("float64"),
                "split": "valid",
            }
        ),
        calib_preds.assign(split="calib")[["id", "ai_win_prob_raw", "ai_win_prob", "split"]],
        test_preds.assign(split="test")[["id", "ai_win_prob_raw", "ai_win_prob", "split"]],
    ]
    prob_all = pd.concat(prob_pieces, ignore_index=True)
    merged = ds.merge(prob_all, on="id", how="inner", validate="one_to_one")
    if len(merged) != len(ds):
        raise RuntimeError(f"OOF/split prob merge count mismatch: {len(merged)} vs {len(ds)}")
    return merged


def _nth_in_sorted_group(
    df_sorted: pd.DataFrame,
    group_col: str,
    val_col: str,
    n_idx: int,
    prefix: str,
) -> pd.Series:
    pos = df_sorted.groupby(group_col, sort=False).cumcount()
    sub = df_sorted.loc[pos == n_idx, [group_col, val_col]].set_index(group_col)[val_col]
    return sub.rename(f"{prefix}_{n_idx}")


def build_race_upset_features(
    horse_df: pd.DataFrame,
    include_targets: bool = True,
) -> pd.DataFrame:
    """Aggregate horse-level rows + AI win probabilities into race-level features.

    Designed identically for historical dataset training/evaluation and live
    pre-race inference (`include_targets=False`). Handles missing market odds
    or popularity cleanly as NaN without failing.
    """
    df = horse_df.copy()
    df["ai_win_prob"] = pd.to_numeric(df["ai_win_prob"], errors="coerce").astype("float64")
    if "ai_win_prob_raw" not in df.columns:
        df["ai_win_prob_raw"] = df["ai_win_prob"]
    df["ai_win_prob_raw"] = pd.to_numeric(df["ai_win_prob_raw"], errors="coerce").astype("float64")
    df["ai_raw_logit"] = logit_prob(clip_prob(df["ai_win_prob_raw"].fillna(1e-4).to_numpy()))

    # Determine AI rank within each race (1 = highest calibrated win prob)
    df["ai_win_rank"] = (
        df.groupby("race_key", sort=False)["ai_win_prob"]
        .rank(ascending=False, method="first")
        .astype("float64")
    )

    # Sort descending by ai_win_prob for fast rank-slice extractions
    df_ai_sorted = df.sort_values(["race_key", "ai_win_prob", "horse_number"], ascending=[True, False, True])
    ai_pos = df_ai_sorted.groupby("race_key", sort=False).cumcount()

    # Market setup (pre-race popularity / odds; safe when missing)
    has_odds = pd.to_numeric(df.get("win_odds_clean", np.nan), errors="coerce")
    df["_valid_odds"] = np.where((has_odds > 0) & np.isfinite(has_odds), has_odds, np.nan)
    df["_raw_mkt_prob"] = 1.0 / df["_valid_odds"]
    pop_raw = pd.to_numeric(df.get("popularity_clean", np.nan), errors="coerce")
    # Effective market order: popularity_clean if present, else win_odds ascending
    df["_mkt_order_key"] = np.where(np.isfinite(pop_raw) & (pop_raw > 0), pop_raw, df["_valid_odds"])

    df["_mkt_rank"] = (
        df.groupby("race_key", sort=False)["_mkt_order_key"]
        .rank(ascending=True, method="first", na_option="keep")
        .astype("float64")
    )
    df["_race_overround"] = df.groupby("race_key", sort=False)["_raw_mkt_prob"].transform(lambda s: s.sum(min_count=1))
    df["_mkt_prob_norm"] = np.where(
        np.isfinite(df["_raw_mkt_prob"]) & (df["_race_overround"] >= 1.0),
        df["_raw_mkt_prob"] / df["_race_overround"],
        np.nan,
    )

    # Race base metadata (one row per race_key)
    meta_cols = [
        "race_key", "race_id", "date", "year", "venue", "surface", "race_class",
        "track_condition", "distance", "race_no", "month", "is_turf", "is_dirt",
        "is_jump", "is_named_race", "actual_field_size",
        "field_front_runner_count", "field_front_runner_ratio",
    ]
    if "split" in df.columns:
        meta_cols.append("split")
    available_meta = [c for c in meta_cols if c in df.columns]
    race_df = df[available_meta].drop_duplicates(subset=["race_key"]).set_index("race_key")
    if "actual_field_size" not in race_df.columns:
        race_df["actual_field_size"] = df.groupby("race_key").size().astype("int16")

    # 1) AI probability distribution & capability gaps
    top1 = df_ai_sorted.loc[ai_pos == 0].set_index("race_key")["ai_win_prob"]
    top2 = df_ai_sorted.loc[ai_pos == 1].set_index("race_key")["ai_win_prob"]
    top3 = df_ai_sorted.loc[ai_pos == 2].set_index("race_key")["ai_win_prob"]
    top4 = df_ai_sorted.loc[ai_pos == 3].set_index("race_key")["ai_win_prob"]

    race_df["ai_top1_prob"] = top1
    race_df["ai_top2_prob"] = top2
    race_df["ai_top3_prob"] = top3
    race_df["ai_top4_prob"] = top4
    race_df["ai_top2_prob_sum"] = df_ai_sorted.loc[ai_pos < 2].groupby("race_key")["ai_win_prob"].sum()
    race_df["ai_top3_prob_sum"] = df_ai_sorted.loc[ai_pos < 3].groupby("race_key")["ai_win_prob"].sum()
    race_df["ai_top5_prob_sum"] = df_ai_sorted.loc[ai_pos < 5].groupby("race_key")["ai_win_prob"].sum()
    race_df["ai_top1_top2_gap"] = race_df["ai_top1_prob"] - race_df["ai_top2_prob"]
    race_df["ai_top1_top3_gap"] = race_df["ai_top1_prob"] - race_df["ai_top3_prob"]
    race_df["ai_top2_top3_gap"] = race_df["ai_top2_prob"] - race_df["ai_top3_prob"]

    ai_grp = df.groupby("race_key", sort=False)["ai_win_prob"]
    race_df["ai_top1_median_gap"] = race_df["ai_top1_prob"] - ai_grp.median()
    race_df["ai_top1_to_top2_ratio"] = race_df["ai_top1_prob"] / race_df["ai_top2_prob"].clip(lower=1e-6)
    race_df["ai_top1_to_uniform_ratio"] = race_df["ai_top1_prob"] * race_df["actual_field_size"].astype("float64")

    p_clipped = clip_prob(df["ai_win_prob"].fillna(1e-6).to_numpy())
    df["_neg_p_log_p"] = -p_clipped * np.log(p_clipped)
    df["_p_sq"] = p_clipped * p_clipped

    race_df["ai_prob_entropy"] = df.groupby("race_key")["_neg_p_log_p"].sum()
    log_n = np.log(race_df["actual_field_size"].clip(lower=2).astype("float64"))
    race_df["ai_prob_norm_entropy"] = race_df["ai_prob_entropy"] / log_n
    race_df["ai_prob_herfindahl"] = df.groupby("race_key")["_p_sq"].sum()
    race_df["ai_effective_contenders"] = 1.0 / race_df["ai_prob_herfindahl"].clip(lower=1e-9)
    race_df["ai_prob_cv"] = ai_grp.std().fillna(0.0) / ai_grp.mean().clip(lower=1e-9)
    race_df["ai_prob_top1_confidence"] = race_df["ai_top1_prob"] - (1.0 / race_df["actual_field_size"].clip(lower=1).astype("float64"))

    # Raw pre-normalization confidence & logit spread
    raw_grp = df.groupby("race_key", sort=False)["ai_win_prob_raw"]
    raw_top1 = df_ai_sorted.loc[ai_pos == 0].set_index("race_key")["ai_win_prob_raw"]
    raw_top2 = df_ai_sorted.loc[ai_pos == 1].set_index("race_key")["ai_win_prob_raw"]
    race_df["ai_raw_prob_max"] = raw_grp.max()
    race_df["ai_raw_prob_top1_top2_gap"] = raw_top1 - raw_top2
    race_df["ai_raw_prob_sum"] = raw_grp.sum()
    race_df["ai_raw_prob_std"] = raw_grp.std().fillna(0.0)

    logit_grp = df.groupby("race_key", sort=False)["ai_raw_logit"]
    logit_top1 = df_ai_sorted.loc[ai_pos == 0].set_index("race_key")["ai_raw_logit"]
    logit_top2 = df_ai_sorted.loc[ai_pos == 1].set_index("race_key")["ai_raw_logit"]
    race_df["ai_raw_logit_max"] = logit_grp.max()
    race_df["ai_raw_logit_std"] = logit_grp.std().fillna(0.0)
    race_df["ai_raw_logit_top1_top2_gap"] = logit_top1 - logit_top2

    # 2) Pace & running-style distribution
    style_s = df.get("prev1_running_style", pd.Series("", index=df.index)).fillna("").astype(str)
    df["_is_nige"] = (style_s == "逃げ").astype("float64")
    df["_is_senko"] = (style_s == "先行").astype("float64")
    df["_is_sashi"] = (style_s == "差し").astype("float64")
    df["_is_oikomi"] = (style_s == "追込").astype("float64")
    df["_front_prob"] = np.where(df.get("prev_front_runner_flag", 0).fillna(0) == 1, df["ai_win_prob"], 0.0)
    df["_closer_prob"] = np.where((df["_is_sashi"] == 1) | (df["_is_oikomi"] == 1), df["ai_win_prob"], 0.0)

    race_df["nige_count"] = df.groupby("race_key")["_is_nige"].sum()
    race_df["senko_count"] = df.groupby("race_key")["_is_senko"].sum()
    race_df["sashi_count"] = df.groupby("race_key")["_is_sashi"].sum()
    race_df["oikomi_count"] = df.groupby("race_key")["_is_oikomi"].sum()
    n_f = race_df["actual_field_size"].clip(lower=1).astype("float64")
    race_df["nige_ratio"] = race_df["nige_count"] / n_f
    race_df["pace_pressure_index"] = (race_df["nige_count"] * 2.0 + race_df["senko_count"]) / n_f
    race_df["front_runner_ai_prob_sum"] = df.groupby("race_key")["_front_prob"].sum()
    race_df["closer_ai_prob_sum"] = df.groupby("race_key")["_closer_prob"].sum()
    if "field_front_runner_count" not in race_df.columns:
        race_df["field_front_runner_count"] = race_df["nige_count"] + race_df["senko_count"]
    if "field_front_runner_ratio" not in race_df.columns:
        race_df["field_front_runner_ratio"] = race_df["field_front_runner_count"] / n_f

    race_df["prev1_pci_mean"] = df.groupby("race_key")["prev1_pci"].mean()
    race_df["prev1_pci_std"] = df.groupby("race_key")["prev1_pci"].std()
    race_df["prev1_rpci_mean"] = df.groupby("race_key")["prev1_rpci"].mean()

    # 3) Aptitude, form & uncertainty / data-sparsity spread
    df_sc = df.sort_values(["race_key", "suitei_pit_base_score"], ascending=[True, False])
    sc_pos = df_sc.groupby("race_key", sort=False).cumcount()
    sc1 = df_sc.loc[sc_pos == 0].set_index("race_key")["suitei_pit_base_score"]
    sc2 = df_sc.loc[sc_pos == 1].set_index("race_key")["suitei_pit_base_score"]
    race_df["suitei_score_max"] = sc1
    race_df["suitei_score_top1_top2_gap"] = sc1 - sc2
    race_df["suitei_score_std"] = df.groupby("race_key")["suitei_pit_base_score"].std()

    df_sp = df.dropna(subset=["prev1_speed_index"]).sort_values(["race_key", "prev1_speed_index"], ascending=[True, False])
    sp_pos = df_sp.groupby("race_key", sort=False).cumcount()
    sp1 = df_sp.loc[sp_pos == 0].set_index("race_key")["prev1_speed_index"]
    sp2 = df_sp.loc[sp_pos == 1].set_index("race_key")["prev1_speed_index"]
    race_df["prev1_speed_max"] = sp1
    race_df["prev1_speed_top1_top2_gap"] = sp1 - sp2
    race_df["prev1_speed_std"] = df.groupby("race_key")["prev1_speed_index"].std()
    race_df["field_valid_speed_ratio"] = df.groupby("race_key")["prev1_speed_index"].apply(lambda s: s.notna().mean())

    race_df["career_starts_mean"] = df.groupby("race_key")["career_starts"].mean()
    race_df["career_starts_std"] = df.groupby("race_key")["career_starts"].std()
    df["_low_exp"] = (df["career_starts"].fillna(0) <= 2).astype("float64")
    df["_layoff"] = (df["days_since_prev"].fillna(0) >= 63).astype("float64")
    df["_jchg"] = (df["jockey_change_flag"].fillna(0) == 1).astype("float64")
    df["_dchg"] = (df["abs_distance_diff"].fillna(0) >= 200).astype("float64")
    df["_schg"] = (df["surface_change"].fillna(0) == 1).astype("float64")

    race_df["low_experience_ratio"] = df.groupby("race_key")["_low_exp"].mean()
    race_df["layoff_ratio"] = df.groupby("race_key")["_layoff"].mean()
    race_df["jockey_change_ratio"] = df.groupby("race_key")["_jchg"].mean()
    race_df["distance_change_ratio"] = df.groupby("race_key")["_dchg"].mean()
    race_df["surface_change_ratio"] = df.groupby("race_key")["_schg"].mean()
    race_df["jockey_win_rate_max"] = df.groupby("race_key")["jockey_pit_win_rate"].max()
    race_df["jockey_win_rate_std"] = df.groupby("race_key")["jockey_pit_win_rate"].std()
    race_df["sire_win_rate_std"] = df.groupby("race_key")["sire_pit_win_rate"].std()
    race_df["body_weight_diff_abs_mean"] = df.groupby("race_key")["body_weight_diff_abs"].mean()

    # 4) Market reliability & AI-vs-market alignment (cleanly NaN if market absent)
    df["_has_valid_odds_flag"] = df["_valid_odds"].notna().astype("float64")
    race_df["market_valid_odds_ratio"] = df.groupby("race_key")["_has_valid_odds_flag"].mean()
    race_df["market_overround"] = df.groupby("race_key")["_raw_mkt_prob"].sum(min_count=1)

    mkt_sorted = df.dropna(subset=["_mkt_rank"]).sort_values(["race_key", "_mkt_rank"], ascending=[True, True])
    mkt_pos = mkt_sorted.groupby("race_key", sort=False).cumcount()

    fav1 = mkt_sorted.loc[mkt_pos == 0].set_index("race_key")
    fav2 = mkt_sorted.loc[mkt_pos == 1].set_index("race_key")
    fav3 = mkt_sorted.loc[mkt_pos == 2].set_index("race_key")
    fav4 = mkt_sorted.loc[mkt_pos == 3].set_index("race_key")

    race_df["market_fav1_odds"] = fav1["_valid_odds"]
    race_df["market_fav2_odds"] = fav2["_valid_odds"]
    race_df["market_fav3_odds"] = fav3["_valid_odds"]
    race_df["market_fav1_raw_prob"] = 1.0 / race_df["market_fav1_odds"]
    race_df["market_fav1_prob"] = fav1["_mkt_prob_norm"]
    race_df["market_top2_prob_sum"] = mkt_sorted.loc[mkt_pos < 2].groupby("race_key")["_mkt_prob_norm"].sum(min_count=2)
    race_df["market_top3_prob_sum"] = mkt_sorted.loc[mkt_pos < 3].groupby("race_key")["_mkt_prob_norm"].sum(min_count=3)
    race_df["market_fav1_fav2_odds_ratio"] = race_df["market_fav2_odds"] / race_df["market_fav1_odds"].clip(lower=1.0)
    race_df["market_fav3_fav4_odds_ratio"] = fav4["_valid_odds"] / race_df["market_fav3_odds"].clip(lower=1.0)

    mp = df["_mkt_prob_norm"].to_numpy()
    mp_valid = np.isfinite(mp) & (mp > 0)
    df["_mkt_entropy_term"] = np.where(mp_valid, -np.clip(mp, 1e-12, 1.0) * np.log(np.clip(mp, 1e-12, 1.0)), np.nan)
    df["_mkt_sq_term"] = np.where(mp_valid, mp * mp, np.nan)
    race_df["market_prob_entropy"] = df.groupby("race_key")["_mkt_entropy_term"].sum(min_count=1)
    race_df["market_prob_norm_entropy"] = race_df["market_prob_entropy"] / log_n
    mkt_hhi = df.groupby("race_key")["_mkt_sq_term"].sum(min_count=1)
    race_df["market_effective_contenders"] = 1.0 / mkt_hhi.clip(lower=1e-9)

    # AI vs Market divergence
    race_df["ai_fav1_prob"] = fav1["ai_win_prob"]
    race_df["ai_fav1_rank"] = fav1["ai_win_rank"]
    race_df["ai_fav1_vs_ai_top1_gap"] = race_df["ai_top1_prob"] - race_df["ai_fav1_prob"]
    race_df["ai_fav1_prob_diff"] = race_df["ai_fav1_prob"] - race_df["market_fav1_prob"]
    race_df["ai_fav1_market_odds_ev"] = race_df["ai_fav1_prob"] * race_df["market_fav1_odds"]

    mkt_top3_mask = mkt_sorted["_mkt_rank"] <= 3
    race_df["ai_market_top3_prob_sum"] = mkt_sorted.loc[mkt_top3_mask].groupby("race_key")["ai_win_prob"].sum(min_count=1)
    race_df["ai_outside_top3_prob_sum"] = 1.0 - race_df["ai_market_top3_prob_sum"]
    race_df["ai_market_top1_match"] = np.where(
        race_df["ai_fav1_rank"].notna(),
        (race_df["ai_fav1_rank"] == 1).astype("float64"),
        np.nan,
    )
    df["_both_top3"] = np.where(
        df["_mkt_rank"].notna(),
        ((df["ai_win_rank"] <= 3) & (df["_mkt_rank"] <= 3)).astype("float64"),
        np.nan,
    )
    race_df["ai_market_top3_overlap"] = df.groupby("race_key")["_both_top3"].sum(min_count=1)

    df["_l1_diff"] = np.abs(df["ai_win_prob"] - df["_mkt_prob_norm"])
    race_df["ai_market_l1_divergence"] = df.groupby("race_key")["_l1_diff"].sum(min_count=1)

    # Rank correlation between AI rank and Market rank within race
    valid_rank = df["ai_win_rank"].notna() & df["_mkt_rank"].notna()
    df_rk = df.loc[valid_rank, ["race_key", "ai_win_rank", "_mkt_rank"]].copy()
    if len(df_rk):
        ai_c = df_rk["ai_win_rank"] - df_rk.groupby("race_key", sort=False)["ai_win_rank"].transform("mean")
        mk_c = df_rk["_mkt_rank"] - df_rk.groupby("race_key", sort=False)["_mkt_rank"].transform("mean")
        df_rk["_cov"] = ai_c * mk_c
        df_rk["_v1"] = ai_c * ai_c
        df_rk["_v2"] = mk_c * mk_c
        rk_agg = df_rk.groupby("race_key")[["_cov", "_v1", "_v2"]].sum()
        denom = np.sqrt(rk_agg["_v1"] * rk_agg["_v2"])
        race_df["ai_market_rank_corr"] = pd.Series(
            np.where(denom > 1e-9, rk_agg["_cov"] / denom, np.nan),
            index=rk_agg.index,
        )
    else:
        race_df["ai_market_rank_corr"] = np.nan

    df["_ev_roi"] = np.where(np.isfinite(df["_valid_odds"]), df["ai_win_prob"] * df["_valid_odds"] * 100.0, np.nan)
    df["_ev_ge100"] = np.where(np.isfinite(df["_ev_roi"]), (df["_ev_roi"] >= 100.0).astype("float64"), np.nan)
    df["_non_fav3_ev"] = np.where(
        np.isfinite(df["_ev_roi"]) & (df["_mkt_rank"] > 3),
        df["_ev_roi"],
        np.nan,
    )
    race_df["ai_max_ev"] = df.groupby("race_key")["_ev_roi"].max()
    race_df["ai_ev_ge100_count"] = df.groupby("race_key")["_ev_ge100"].sum(min_count=1)
    race_df["ai_non_fav3_max_ev"] = df.groupby("race_key")["_non_fav3_ev"].max()

    # 5) Ground-truth race targets (NEVER used as features)
    if include_targets and "target_win" in df.columns:
        pop1_rows = df[pd.to_numeric(df["popularity_clean"], errors="coerce") == 1]
        pop1_won = pop1_rows.groupby("race_key")["target_win"].max()
        race_df["target_fav1_loses"] = np.where(pop1_won.reindex(race_df.index).notna(), 1.0 - pop1_won.reindex(race_df.index), np.nan)

        win_rows = df[df["target_win"] == 1]
        win_pop_min = win_rows.groupby("race_key")["popularity_clean"].min()
        race_df["winner_popularity"] = win_pop_min.reindex(race_df.index)
        race_df["target_upset_top3"] = np.where(
            race_df["winner_popularity"].notna(),
            (race_df["winner_popularity"] > 3).astype("float64"),
            np.nan,
        )
        race_df["winner_odds"] = win_rows.groupby("race_key")["_valid_odds"].min().reindex(race_df.index)
        if "win_payout" in df.columns:
            race_df["winner_payout"] = win_rows.groupby("race_key")["win_payout"].max().reindex(race_df.index)

    race_df = race_df.reset_index()
    return race_df


def prepare_upset_matrix(
    df: pd.DataFrame,
    feature_cols: tuple[str, ...] = UPSET_FEATURE_COLUMNS,
    cat_vocab: dict[str, list[str]] | None = None,
) -> tuple[pd.DataFrame, dict[str, list[str]]]:
    """Prepare categorical and numeric matrix cleanly for LightGBM race upset models."""
    cat_cols = [c for c in UPSET_CATEGORICAL_FEATURES if c in feature_cols]
    num_cols = [c for c in feature_cols if c not in UPSET_CATEGORICAL_FEATURES]
    X = df[list(cat_cols) + num_cols].copy()

    vocab: dict[str, list[str]] = {}
    for col in cat_cols:
        s = X[col].fillna("欠損").astype(str)
        cats = sorted(s.unique().tolist()) if cat_vocab is None else cat_vocab[col]
        vocab[col] = cats
        X[col] = pd.Categorical(s, categories=cats)

    for col in num_cols:
        X[col] = pd.to_numeric(X[col], errors="coerce").astype("float32")
    return X, vocab


def build_and_save_race_dataset(force_oof: bool = False) -> pd.DataFrame:
    if not DATA_PATH.exists():
        raise FileNotFoundError(f"dataset.parquet が見つかりません: {DATA_PATH}")

    ds = pd.read_parquet(DATA_PATH)
    calibrator = _load_calibrator()
    merged = _attach_calibrated_probs(ds, calibrator, force_oof=force_oof)

    t0 = time.time()
    race_df = build_race_upset_features(merged, include_targets=True)
    race_df.to_parquet(RACE_DATASET_PATH, index=False)
    print(f"Built race upset dataset: {len(race_df):,} races x {race_df.shape[1]} cols in {time.time() - t0:.2f}s -> {RACE_DATASET_PATH}")
    return race_df


def main() -> None:
    race_df = build_and_save_race_dataset(force_oof=False)
    for sp, sub in race_df.groupby("split"):
        f1 = sub["target_fav1_loses"].dropna()
        u3 = sub["target_upset_top3"].dropna()
        print(
            f"Split {sp:5s}: races={len(sub):5d} | "
            f"fav1_loses={f1.mean():.4f} (n={len(f1)}) | "
            f"upset_top3={u3.mean():.4f} (n={len(u3)})"
        )


if __name__ == "__main__":
    main()
