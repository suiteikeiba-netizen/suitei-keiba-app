"""Phase 10: Live production monitoring, settled-race audit, and drift alerts.

Compares persisted `ai_horse_predictions` and `ai_race_predictions` against
settled official results (`race_entries`) once races finish, tracks real ROI,
upset accuracy, probability integrity, and model staleness, and outputs a
structured audit report to `ml/artifacts/production_monitoring_report.json`.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from typing import Any
import urllib.parse
import urllib.request

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parent
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from expected_value import evaluate_win_bet_subset  # noqa: E402
from metrics import evaluate_binary_probabilities, evaluate_race_ranking  # noqa: E402
from predict_upcoming import LATEST_OUTPUT_PATH, load_env_local  # noqa: E402
from upset_model import evaluate_upset_tiers  # noqa: E402

MONITORING_REPORT_PATH = ML_DIR / "artifacts" / "production_monitoring_report.json"


def _fetch_supabase_table(env: dict[str, str], query_path: str) -> list[dict[str, Any]]:
    url = env["NEXT_PUBLIC_SUPABASE_URL"].rstrip("/")
    key = env["SUPABASE_SERVICE_ROLE_KEY"]
    req = urllib.request.Request(
        f"{url}/rest/v1/{query_path}",
        headers={"apikey": key, "Authorization": f"Bearer {key}"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_live_predictions_from_db(env: dict[str, str], date_from: str | None = None) -> dict[str, Any]:
    """Load recent persisted predictions and model runs from Supabase."""
    date_filter = f"&race_date=gte.{urllib.parse.quote(date_from)}" if date_from else ""
    races = _fetch_supabase_table(env, f"ai_race_predictions?select=*&order=race_date.desc,race_id.asc{date_filter}&limit=500")
    horses = _fetch_supabase_table(env, f"ai_horse_predictions?select=*&order=race_date.desc,race_id.asc,horse_number.asc{date_filter}&limit=8000")
    models = _fetch_supabase_table(env, "ai_model_runs?select=*")
    return {"races": races, "horses": horses, "models": models}


def fetch_settled_results_for_dates(env: dict[str, str], dates: list[str]) -> list[dict[str, Any]]:
    if not dates:
        return []
    min_d = min(dates)
    max_d = max(dates)
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        chunk = _fetch_supabase_table(
            env,
            "race_entries?select=id,date,venue,finish,popularity,win_odds,win_payout,place_payout"
            f"&date=gte.{min_d}&date=lte.{max_d}&finish=gt.0&order=id.asc&limit=1000&offset={offset}",
        )
        if not chunk:
            break
        rows.extend(chunk)
        if len(chunk) < 1000:
            break
        offset += 1000
    return rows


def evaluate_live_predictions(
    pred_races: list[dict[str, Any]],
    pred_horses: list[dict[str, Any]],
    settled_entries: list[dict[str, Any]],
    models: list[dict[str, Any]] | None = None,
    stale_days_threshold: int = 35,
) -> dict[str, Any]:
    """Compute production monitoring metrics, integrity checks, and drift alerts."""
    now = datetime.now(timezone.utc)
    alerts: list[str] = []

    if not pred_horses or not pred_races:
        return {
            "generated_at_utc": now.isoformat(),
            "predicted_races": 0,
            "settled_races": 0,
            "pending_races": 0,
            "integrity": {"probability_sum_ok": True, "no_fake_ev_leak": True},
            "win_model_live": None,
            "ev_live": None,
            "upset_live": None,
            "model_staleness_days": None,
            "alerts": ["No live predictions found to monitor."],
            "retrain_recommended": False,
        }

    h_df = pd.DataFrame(pred_horses).copy()
    r_df = pd.DataFrame(pred_races).copy()

    # 1) Integrity checks on predicted data regardless of settlement
    active_h = h_df[~h_df["is_scratched"].fillna(False).astype(bool)].copy()
    prob_sums = active_h.groupby("race_id")["ai_win_prob"].sum()
    max_sum_err = float(np.max(np.abs(prob_sums.to_numpy(dtype=float) - 1.0))) if len(prob_sums) else 0.0
    prob_sum_ok = max_sum_err < 1e-3
    if not prob_sum_ok:
        alerts.append(f"Race probability sum deviation exceeded tolerance: max_abs_err={max_sum_err:.5f}")

    no_ev = h_df[~h_df["ev_computable"].fillna(False).astype(bool)]
    fake_ev_count = int(no_ev["expected_roi"].notna().sum()) if "expected_roi" in no_ev.columns and len(no_ev) else 0
    no_fake_ev_leak = fake_ev_count == 0
    if not no_fake_ev_leak:
        alerts.append(f"Detected {fake_ev_count} rows where ev_computable=False yet expected_roi is non-null.")

    # 2) Model staleness check
    staleness_days: float | None = None
    if models:
        active_win = [m for m in models if m.get("is_active") and m.get("role") == "win_probability"]
        if active_win and active_win[0].get("training_completed_at"):
            ts = datetime.fromisoformat(str(active_win[0]["training_completed_at"]).replace("Z", "+00:00"))
            staleness_days = round((now - ts).total_seconds() / 86400.0, 2)
            if staleness_days > stale_days_threshold:
                alerts.append(
                    f"Active model {active_win[0]['model_version']} is {staleness_days} days old (>{stale_days_threshold}d). Weekly retrain recommended."
                )

    # 3) Join settled race_entries by (race_key, horse_number)
    win_live: dict[str, Any] | None = None
    ev_live: dict[str, Any] | None = None
    upset_live: list[dict[str, Any]] | None = None
    settled_race_count = 0

    if settled_entries:
        act_df = pd.DataFrame(settled_entries).copy()
        parts = act_df["id"].astype(str).str.split("-", expand=True)
        if parts.shape[1] >= 4:
            act_df["race_key"] = parts[0] + "-" + parts[1] + "-" + parts[2]
            act_df["horse_number"] = pd.to_numeric(parts[3], errors="coerce").fillna(0).astype(int)
            act_df["finish"] = pd.to_numeric(act_df["finish"], errors="coerce").fillna(99).astype(int)
            act_df["actual_win_odds"] = pd.to_numeric(act_df.get("win_odds"), errors="coerce")
            act_df["actual_popularity"] = pd.to_numeric(act_df.get("popularity"), errors="coerce")
            act_df["win_payout"] = pd.to_numeric(act_df.get("win_payout"), errors="coerce").fillna(0.0)

            active_h["horse_number"] = pd.to_numeric(active_h["horse_number"], errors="coerce").fillna(0).astype(int)
            joined = active_h.merge(
                act_df[["race_key", "horse_number", "finish", "actual_win_odds", "actual_popularity", "win_payout"]],
                on=["race_key", "horse_number"],
                how="inner",
            )
            if len(joined):
                settled_race_keys = set(joined["race_key"].unique())
                settled_race_count = len(settled_race_keys)
                joined["target_win"] = (joined["finish"] == 1).astype(int)
                joined["target_place"] = (joined["finish"] <= 3).astype(int)

                prob_m = evaluate_binary_probabilities(joined["target_win"].to_numpy(), joined["ai_win_prob"].to_numpy())
                rank_m = evaluate_race_ranking(joined, "ai_win_prob")
                win_live = {"probability_metrics": prob_m, "ranking_metrics": rank_m}

                if prob_m["log_loss"] > 0.27:
                    alerts.append(f"Live win log_loss elevated ({prob_m['log_loss']:.4f} > 0.27). Inspect calibration or retrain.")

                # EV monitoring on computable rows (or post-hoc fallback odds check)
                ev_comp = joined[joined["ev_computable"].fillna(False).astype(bool)].copy()
                if len(ev_comp):
                    ev_comp["win_odds_clean"] = pd.to_numeric(ev_comp["win_odds"], errors="coerce")
                    ev_live = {
                        "all_computable": evaluate_win_bet_subset(ev_comp),
                        "ev_ge_100": evaluate_win_bet_subset(ev_comp[pd.to_numeric(ev_comp["expected_roi"], errors="coerce") >= 100.0]),
                        "ev_ge_110": evaluate_win_bet_subset(ev_comp[pd.to_numeric(ev_comp["expected_roi"], errors="coerce") >= 110.0]),
                    }
                else:
                    ev_live = {"note": "0 rows had live pre-race win_odds at prediction freeze time."}

                # Race upset monitoring
                settled_r = r_df[r_df["race_key"].isin(settled_race_keys)].copy()
                pop1_won = joined[joined["actual_popularity"] == 1].groupby("race_key")["target_win"].max()
                win_rows = joined[joined["target_win"] == 1]
                win_pop = win_rows.groupby("race_key")["actual_popularity"].min()
                win_odds_s = win_rows.groupby("race_key")["actual_win_odds"].min()
                win_pay_s = win_rows.groupby("race_key")["win_payout"].max()

                settled_r["target_fav1_loses"] = np.where(
                    settled_r["race_key"].map(pop1_won).notna(),
                    1.0 - settled_r["race_key"].map(pop1_won),
                    np.nan,
                )
                settled_r["target_upset_top3"] = np.where(
                    settled_r["race_key"].map(win_pop).notna(),
                    (settled_r["race_key"].map(win_pop) > 3).astype(float),
                    np.nan,
                )
                settled_r["winner_odds"] = settled_r["race_key"].map(win_odds_s)
                settled_r["winner_payout"] = settled_r["race_key"].map(win_pay_s)
                settled_r["ai_prob_norm_entropy"] = pd.to_numeric(settled_r["race_uncertainty"], errors="coerce")
                upset_live = evaluate_upset_tiers(settled_r)

    total_races = int(len(r_df))
    retrain_recommended = any("retrain" in a.lower() or "elevated" in a.lower() for a in alerts)
    return {
        "generated_at_utc": now.isoformat(),
        "predicted_races": total_races,
        "settled_races": settled_race_count,
        "pending_races": max(0, total_races - settled_race_count),
        "integrity": {
            "probability_sum_ok": prob_sum_ok,
            "max_prob_sum_abs_error": round(max_sum_err, 8),
            "no_fake_ev_leak": no_fake_ev_leak,
            "fake_ev_count": fake_ev_count,
        },
        "win_model_live": win_live,
        "ev_live": ev_live,
        "upset_live": upset_live,
        "model_staleness_days": staleness_days,
        "alerts": alerts,
        "retrain_recommended": retrain_recommended,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Phase 10 production monitoring & live outcome audit.")
    parser.add_argument("--from", dest="date_from", default=None, help="Minimum predicted race_date (YYYY-MM-DD)")
    parser.add_argument("--offline", action="store_true", help="Evaluate latest_upcoming_predictions.json without Supabase network calls")
    args = parser.parse_args()

    if args.offline:
        if not LATEST_OUTPUT_PATH.exists():
            raise FileNotFoundError(f"Offline snapshot missing: {LATEST_OUTPUT_PATH}")
        local = json.loads(LATEST_OUTPUT_PATH.read_text(encoding="utf-8"))
        report = evaluate_live_predictions(local["races"], local["horses"], [], local.get("models"))
    else:
        env = load_env_local()
        live = fetch_live_predictions_from_db(env, date_from=args.date_from)
        dates = sorted({str(r["race_date"])[:10] for r in live["races"] if r.get("race_date")})
        settled = fetch_settled_results_for_dates(env, dates)
        report = evaluate_live_predictions(live["races"], live["horses"], settled, live["models"])

    MONITORING_REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
