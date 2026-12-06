"""Phase 5: Expected Value (EV) analysis engine and historical odds backtesting.

Combines probability-calibrated AI win probabilities (`ai_win_prob`) with win
odds (`win_odds_clean`) strictly when valid odds are present:
- expected_roi  = ai_win_prob * win_odds_clean * 100
- expected_edge = ai_win_prob * win_odds_clean - 1
- market_implied_prob = 1 / win_odds_clean
- market_implied_prob_norm = market_implied_prob / race_overround (takeout-adjusted)

Rows with missing or non-positive odds are left as NaN for EV fields and are
excluded from EV backtesting.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence

import numpy as np
import pandas as pd

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts" / "lgbm_win_v1"
CALIB_CALIBRATED_PATH = ARTIFACT_DIR / "preds_calib_calibrated.parquet"
TEST_CALIBRATED_PATH = ARTIFACT_DIR / "preds_test_calibrated.parquet"
CALIB_EV_PATH = ARTIFACT_DIR / "preds_calib_ev.parquet"
TEST_EV_PATH = ARTIFACT_DIR / "preds_test_ev.parquet"
EV_REPORT_PATH = ARTIFACT_DIR / "ev_report.json"

STANDARD_JRA_WIN_TAKEOUT = 0.20
MIN_VALID_RACE_OVERROUND = 1.0
EV_THRESHOLDS: tuple[float, ...] = (80.0, 90.0, 100.0, 110.0, 120.0, 130.0, 150.0)
ODDS_BANDS: tuple[tuple[float, float, str], ...] = (
    (1.0, 3.0, "1.0-2.9"),
    (3.0, 5.0, "3.0-4.9"),
    (5.0, 10.0, "5.0-9.9"),
    (10.0, 20.0, "10.0-19.9"),
    (20.0, 50.0, "20.0-49.9"),
    (50.0, float("inf"), "50.0+"),
)


def compute_expected_value_frame(df: pd.DataFrame) -> pd.DataFrame:
    """Compute AI expected value and market implied probability metrics.

    Missing or non-positive win odds yield NaN across all EV and market
    implied probability columns and set `ev_computable = False`.
    """
    required = {"race_key", "ai_win_prob", "win_odds_clean"}
    missing_cols = required - set(df.columns)
    if missing_cols:
        raise ValueError(f"Missing required columns for EV computation: {sorted(missing_cols)}")

    out = df.copy()
    probs = pd.to_numeric(out["ai_win_prob"], errors="coerce").astype("float64")
    odds = pd.to_numeric(out["win_odds_clean"], errors="coerce").astype("float64")

    valid_mask = np.isfinite(probs.to_numpy()) & (probs.to_numpy() >= 0.0) & np.isfinite(odds.to_numpy()) & (odds.to_numpy() > 0.0)
    if "has_valid_odds" in out.columns:
        valid_mask = valid_mask & (pd.to_numeric(out["has_valid_odds"], errors="coerce").fillna(0).to_numpy() == 1)

    n = len(out)
    expected_roi = np.full(n, np.nan, dtype="float64")
    expected_edge = np.full(n, np.nan, dtype="float64")
    market_implied_prob = np.full(n, np.nan, dtype="float64")

    probs_arr = probs.to_numpy()
    odds_arr = odds.to_numpy()

    expected_roi[valid_mask] = probs_arr[valid_mask] * odds_arr[valid_mask] * 100.0
    expected_edge[valid_mask] = probs_arr[valid_mask] * odds_arr[valid_mask] - 1.0
    market_implied_prob[valid_mask] = 1.0 / odds_arr[valid_mask]

    out["ev_computable"] = valid_mask
    out["expected_roi"] = expected_roi
    out["expected_edge"] = expected_edge
    out["market_implied_prob"] = market_implied_prob

    # Per-race takeout normalization: only normalize when valid market pool
    # has sum(1 / odds) >= 1.0 so missing heavy favorites do not inflate probs.
    out["race_valid_odds_ratio"] = (
        pd.Series(valid_mask.astype("float64"), index=out.index)
        .groupby(out["race_key"])
        .transform("mean")
        .astype("float64")
    )
    race_overround = (
        pd.Series(market_implied_prob, index=out.index)
        .groupby(out["race_key"])
        .transform(lambda s: s.sum(min_count=1))
        .astype("float64")
    )
    out["race_overround"] = race_overround

    norm_valid = valid_mask & np.isfinite(race_overround.to_numpy()) & (race_overround.to_numpy() >= MIN_VALID_RACE_OVERROUND)
    market_norm = np.full(n, np.nan, dtype="float64")
    overround_arr = race_overround.to_numpy()
    market_norm[norm_valid] = market_implied_prob[norm_valid] / overround_arr[norm_valid]
    out["market_implied_prob_norm"] = market_norm

    prob_edge = np.full(n, np.nan, dtype="float64")
    prob_edge[norm_valid] = probs_arr[norm_valid] - market_norm[norm_valid]
    out["prob_edge"] = prob_edge

    # Rank within race by expected_roi among computable horses (1 = highest EV)
    out["ai_ev_rank"] = (
        out["expected_roi"]
        .groupby(out["race_key"])
        .rank(ascending=False, method="min", na_option="keep")
        .astype("float64")
    )
    return out


def _resolve_win_returns(df: pd.DataFrame) -> np.ndarray:
    """Return actual yen payout per 100-yen win bet using win_payout with fallback."""
    target_win = pd.to_numeric(df["target_win"], errors="coerce").fillna(0).to_numpy() == 1
    odds = pd.to_numeric(df["win_odds_clean"], errors="coerce").fillna(0.0).to_numpy(dtype="float64")
    fallback_payout = np.where(target_win & (odds > 0.0), odds * 100.0, 0.0)
    if "win_payout" not in df.columns:
        return fallback_payout
    payout = pd.to_numeric(df["win_payout"], errors="coerce").fillna(0.0).to_numpy(dtype="float64")
    return np.where(target_win, np.where(payout > 0.0, payout, fallback_payout), 0.0)


def evaluate_win_bet_subset(df_subset: pd.DataFrame) -> dict[str, Any]:
    """Evaluate 100-yen flat win betting metrics on a subset of computable rows."""
    if len(df_subset) == 0:
        return {
            "bets": 0,
            "wins": 0,
            "hit_rate": None,
            "total_stake": 0.0,
            "total_return": 0.0,
            "actual_win_roi": None,
            "avg_odds": None,
            "median_odds": None,
            "avg_ai_win_prob": None,
            "avg_expected_roi": None,
        }

    if "ev_computable" in df_subset.columns:
        valid = df_subset[df_subset["ev_computable"] == True]  # noqa: E712
    else:
        valid = df_subset[pd.to_numeric(df_subset["win_odds_clean"], errors="coerce") > 0]

    bets = int(len(valid))
    if bets == 0:
        return {
            "bets": 0,
            "wins": 0,
            "hit_rate": None,
            "total_stake": 0.0,
            "total_return": 0.0,
            "actual_win_roi": None,
            "avg_odds": None,
            "median_odds": None,
            "avg_ai_win_prob": None,
            "avg_expected_roi": None,
        }

    wins = int((pd.to_numeric(valid["target_win"], errors="coerce").fillna(0) == 1).sum())
    returns = _resolve_win_returns(valid)
    total_stake = float(bets * 100.0)
    total_return = float(returns.sum())
    odds = pd.to_numeric(valid["win_odds_clean"], errors="coerce").astype("float64")
    ai_prob = pd.to_numeric(valid["ai_win_prob"], errors="coerce").astype("float64")
    exp_roi = pd.to_numeric(valid["expected_roi"], errors="coerce").astype("float64")

    return {
        "bets": bets,
        "wins": wins,
        "hit_rate": float(wins / bets),
        "total_stake": total_stake,
        "total_return": total_return,
        "actual_win_roi": float(total_return / total_stake * 100.0),
        "avg_odds": float(odds.mean()),
        "median_odds": float(odds.median()),
        "avg_ai_win_prob": float(ai_prob.mean()),
        "avg_expected_roi": float(exp_roi.mean()),
    }


def _evaluate_odds_bands(valid_df: pd.DataFrame, mask: np.ndarray | None = None) -> list[dict[str, Any]]:
    sub = valid_df if mask is None else valid_df[mask]
    odds = pd.to_numeric(sub["win_odds_clean"], errors="coerce").to_numpy(dtype="float64")
    rows: list[dict[str, Any]] = []
    for low, high, label in ODDS_BANDS:
        if np.isinf(high):
            band_mask = odds >= low
        else:
            band_mask = (odds >= low) & (odds < high)
        metrics = evaluate_win_bet_subset(sub[band_mask])
        metrics["odds_band"] = label
        rows.append(metrics)
    return rows


def backtest_ev_strategies(
    df_ev: pd.DataFrame,
    ev_thresholds: Sequence[float] = EV_THRESHOLDS,
) -> dict[str, Any]:
    """Run historical actual-odds EV backtests across thresholds, filters, and odds bands."""
    total_rows = int(len(df_ev))
    valid_df = df_ev[df_ev["ev_computable"] == True].copy()  # noqa: E712
    computable_rows = int(len(valid_df))
    skipped_rows = total_rows - computable_rows

    exp_roi = valid_df["expected_roi"].to_numpy(dtype="float64")
    odds = valid_df["win_odds_clean"].to_numpy(dtype="float64")
    rank = pd.to_numeric(valid_df["ai_win_rank"], errors="coerce").to_numpy(dtype="float64")
    ev_rank = pd.to_numeric(valid_df["ai_ev_rank"], errors="coerce").to_numpy(dtype="float64")

    strategies: list[dict[str, Any]] = []

    def add_strategy(name: str, mask: np.ndarray, threshold: float | None = None) -> None:
        m = evaluate_win_bet_subset(valid_df[mask])
        m["strategy"] = name
        m["ev_threshold"] = threshold
        m["bet_share_of_valid"] = float(m["bets"] / computable_rows) if computable_rows else 0.0
        strategies.append(m)

    add_strategy("all_valid_odds", np.ones(computable_rows, dtype=bool), None)

    for thresh in ev_thresholds:
        add_strategy(f"ev_ge_{int(thresh)}", exp_roi >= thresh, float(thresh))

    for thresh in (100.0, 110.0, 120.0):
        add_strategy(
            f"ev_ge_{int(thresh)}_rank_le_5",
            (exp_roi >= thresh) & (rank <= 5),
            float(thresh),
        )
        add_strategy(
            f"ev_ge_{int(thresh)}_rank_le_3",
            (exp_roi >= thresh) & (rank <= 3),
            float(thresh),
        )
        add_strategy(
            f"ev_ge_{int(thresh)}_odds_lt_50",
            (exp_roi >= thresh) & (odds < 50.0),
            float(thresh),
        )
        add_strategy(
            f"ev_ge_{int(thresh)}_odds_lt_20",
            (exp_roi >= thresh) & (odds < 20.0),
            float(thresh),
        )
        add_strategy(
            f"top_ev_per_race_ge_{int(thresh)}",
            (ev_rank == 1) & (exp_roi >= thresh),
            float(thresh),
        )

    odds_band_breakdown = {
        "all_valid_odds": _evaluate_odds_bands(valid_df),
        "ev_ge_100": _evaluate_odds_bands(valid_df, exp_roi >= 100.0),
        "ev_ge_120": _evaluate_odds_bands(valid_df, exp_roi >= 120.0),
        "ev_ge_100_rank_le_5": _evaluate_odds_bands(valid_df, (exp_roi >= 100.0) & (rank <= 5)),
    }

    return {
        "total_rows": total_rows,
        "ev_computable_rows": computable_rows,
        "skipped_missing_odds_rows": skipped_rows,
        "valid_odds_coverage": float(computable_rows / total_rows) if total_rows else 0.0,
        "total_races": int(df_ev["race_key"].nunique()),
        "strategies": strategies,
        "odds_band_breakdown": odds_band_breakdown,
    }


def _select_best_calib_strategy(calib_report: dict[str, Any], min_bets: int = 300) -> str:
    """Pick best ROI strategy on Calib with at least min_bets (never touching Test)."""
    eligible = [
        s for s in calib_report["strategies"]
        if s["strategy"] != "all_valid_odds" and s["bets"] >= min_bets and s["actual_win_roi"] is not None
    ]
    if not eligible:
        return "ev_ge_100"
    best = max(eligible, key=lambda s: float(s["actual_win_roi"]))
    return str(best["strategy"])


def _print_strategy_table(title: str, report: dict[str, Any]) -> None:
    print(f"\n=== {title} (computable={report['ev_computable_rows']}/{report['total_rows']}, skipped={report['skipped_missing_odds_rows']}) ===")
    print(f"{'strategy':30s} {'bets':>7s} {'wins':>6s} {'hit%':>7s} {'avgOdds':>8s} {'expROI':>8s} {'actROI':>8s}")
    for row in report["strategies"]:
        hit = f"{row['hit_rate']*100:.2f}%" if row["hit_rate"] is not None else "   N/A"
        avg_o = f"{row['avg_odds']:.2f}" if row["avg_odds"] is not None else "   N/A"
        exp_r = f"{row['avg_expected_roi']:.1f}%" if row["avg_expected_roi"] is not None else "   N/A"
        act_r = f"{row['actual_win_roi']:.2f}%" if row["actual_win_roi"] is not None else "   N/A"
        print(f"{row['strategy']:30s} {row['bets']:7d} {row['wins']:6d} {hit:>7s} {avg_o:>8s} {exp_r:>8s} {act_r:>8s}")


def main() -> None:
    if not CALIB_CALIBRATED_PATH.exists() or not TEST_CALIBRATED_PATH.exists():
        raise FileNotFoundError(
            "Calibrated Phase 4 predictions not found. Run ml/calibrate.py first."
        )

    calib_df = pd.read_parquet(CALIB_CALIBRATED_PATH)
    test_df = pd.read_parquet(TEST_CALIBRATED_PATH)

    calib_ev = compute_expected_value_frame(calib_df)
    test_ev = compute_expected_value_frame(test_df)

    calib_ev.to_parquet(CALIB_EV_PATH, index=False)
    test_ev.to_parquet(TEST_EV_PATH, index=False)

    calib_report = backtest_ev_strategies(calib_ev)
    test_report = backtest_ev_strategies(test_ev)

    selected_calib_strategy = _select_best_calib_strategy(calib_report, min_bets=300)
    selected_on_calib = next(s for s in calib_report["strategies"] if s["strategy"] == selected_calib_strategy)
    selected_on_test = next(s for s in test_report["strategies"] if s["strategy"] == selected_calib_strategy)

    report: dict[str, Any] = {
        "phase": "phase5_expected_value",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "model_version": str(test_ev["model_version"].iloc[0]) if "model_version" in test_ev.columns else "lgbm_win_v1",
        "calibration_version": str(test_ev["calibration_version"].iloc[0]) if "calibration_version" in test_ev.columns else "calibrator_v1",
        "formulas": {
            "expected_roi": "ai_win_prob * win_odds_clean * 100",
            "expected_edge": "ai_win_prob * win_odds_clean - 1",
            "market_implied_prob": "1 / win_odds_clean",
            "market_implied_prob_norm": "market_implied_prob / race_overround (when race_overround >= 1.0)",
            "standard_jra_win_takeout": STANDARD_JRA_WIN_TAKEOUT,
        },
        "missing_odds_policy": "Skip EV computation (NaN) and exclude from EV backtest whenever win_odds_clean <= 0 or NaN.",
        "calib_selected_best_strategy": {
            "selection_rule": "max actual_win_roi on calib with bets >= 300 (test untouched)",
            "strategy": selected_calib_strategy,
            "calib_metrics": selected_on_calib,
            "test_metrics": selected_on_test,
        },
        "calib": calib_report,
        "test": test_report,
        "outputs": {
            "calib_ev_parquet": str(CALIB_EV_PATH),
            "test_ev_parquet": str(TEST_EV_PATH),
        },
    }

    EV_REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    _print_strategy_table("Calib (2025)", calib_report)
    _print_strategy_table("Test (2026 Untouched)", test_report)
    print(f"\nCalib-selected best strategy (>=300 bets): {selected_calib_strategy}")
    print(f"  Calib actual_win_roi={selected_on_calib['actual_win_roi']:.2f}% ({selected_on_calib['bets']} bets)")
    print(f"  Test  actual_win_roi={selected_on_test['actual_win_roi']:.2f}% ({selected_on_test['bets']} bets)")
    print(f"Saved EV report to {EV_REPORT_PATH}")


if __name__ == "__main__":
    main()
