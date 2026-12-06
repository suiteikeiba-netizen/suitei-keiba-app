"""JRA-VAN 抽出CSV (jravan_race_entries.csv / jravan_overseas.csv / jravan_workouts.csv) を
ML用 Parquet (raw_race_entries.parquet / overseas_starts.parquet / workouts.parquet) へ変換・統合する。

- JRA-VAN から取得した正確な race_class (新馬〜G1), impost (斤量), finish_time_sec,
  margin_code_sec, blood_id, jockey_code を優先反映する。
- 万一 JRA-VAN 側で血統(sire/broodmare_sire)が「不明」となった行は、
  既存の raw_race_entries.parquet の血統情報で補完し、データ品質を最大化する。
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import time

import numpy as np
import pandas as pd

ML_DIR = Path(__file__).resolve().parent
DATA_DIR = ML_DIR / "data"
EXTRACT_DIR = DATA_DIR / "jravan_extract"

RAW_OUT = DATA_DIR / "raw_race_entries.parquet"
RAW_BACKUP = DATA_DIR / "raw_race_entries_v1_backup.parquet"
OVERSEAS_OUT = DATA_DIR / "overseas_starts.parquet"
WORKOUTS_OUT = DATA_DIR / "workouts.parquet"


def build_raw_from_jravan(merge_only: bool = False) -> dict[str, object]:
    t0 = time.time()
    race_csv = EXTRACT_DIR / "jravan_race_entries.csv"
    ov_csv = EXTRACT_DIR / "jravan_overseas.csv"
    wo_csv = EXTRACT_DIR / "jravan_workouts.csv"

    summary: dict[str, object] = {}

    if race_csv.exists():
        jv_df = pd.read_csv(race_csv, dtype={"id": str, "blood_id": str, "jockey_code": str, "grade_code": str}, low_memory=False)
        jv_df["date"] = jv_df["date"].astype(str).str.slice(0, 10)
        jv_df = jv_df[jv_df["finish"].fillna(0).astype(int) > 0].copy()
        jv_df = jv_df.drop_duplicates(subset=["id"], keep="last")

        # Backup original v1 parquet once
        if RAW_OUT.exists() and not RAW_BACKUP.exists():
            RAW_OUT.replace(RAW_BACKUP)
            # Re-copy backup back to RAW_OUT temporarily if needed for reading
            existing = pd.read_parquet(RAW_BACKUP)
        elif RAW_OUT.exists():
            existing = pd.read_parquet(RAW_OUT)
        elif RAW_BACKUP.exists():
            existing = pd.read_parquet(RAW_BACKUP)
        else:
            existing = pd.DataFrame()

        # Fill missing sire/bms/farm from existing parquet if JRA-VAN UM had "不明"
        if not existing.empty:
            ex_map_cols = ["id", "sire", "sire_line", "broodmare_sire", "broodmare_sire_line", "farm", "owner"]
            ex_sub = existing[[c for c in ex_map_cols if c in existing.columns]].drop_duplicates(subset=["id"], keep="last").set_index("id")
            for col in ("sire", "sire_line", "broodmare_sire", "broodmare_sire_line", "farm"):
                if col in jv_df.columns and col in ex_sub.columns:
                    missing_mask = jv_df[col].isna() | jv_df[col].astype(str).isin(["", "不明", "その他", "nan"])
                    if missing_mask.any():
                        mapped = jv_df.loc[missing_mask, "id"].map(ex_sub[col])
                        good = mapped.notna() & (~mapped.astype(str).isin(["", "不明", "nan"]))
                        if col == "sire":
                            jv_df.loc[missing_mask[missing_mask].index[good], col] = mapped[good].values
                        elif col in ("broodmare_sire", "sire_line", "broodmare_sire_line"):
                            jv_df.loc[missing_mask[missing_mask].index[good], col] = mapped[good].values
                        elif col == "farm":
                            good_f = mapped.isin(["ノーザンF", "社台F"])
                            jv_df.loc[missing_mask[missing_mask].index[good_f], col] = mapped[good_f].values

        if merge_only and not existing.empty:
            # Update existing rows with new JRA-VAN rows
            for col in jv_df.columns:
                if col not in existing.columns:
                    existing[col] = np.nan
            for col in existing.columns:
                if col not in jv_df.columns:
                    jv_df[col] = np.nan
            out_df = pd.concat([existing, jv_df[existing.columns]], ignore_index=True)
            out_df = out_df.drop_duplicates(subset=["id"], keep="last")
        else:
            out_df = jv_df

        # Ensure standard columns exist
        for col in ("prev_finish", "best_course_time_sec", "best_course_going", "prev_margin_sec", "prev_margin_label",
                    "distance_change", "interval", "speed_index", "jockey_change", "ride_streak", "pci", "pci3", "rpci"):
            if col not in out_df.columns:
                out_df[col] = np.nan

        out_df = out_df.sort_values(["date", "id"], kind="mergesort").reset_index(drop=True)
        out_df.to_parquet(RAW_OUT, index=False)

        ft = pd.to_numeric(out_df["finish_time_sec"], errors="coerce")
        imp = pd.to_numeric(out_df["impost"], errors="coerce")
        summary["races"] = {
            "rows": int(len(out_df)),
            "date_min": str(out_df["date"].min()),
            "date_max": str(out_df["date"].max()),
            "impost_coverage": round(float(imp.notna().mean()), 4),
            "finish_time_coverage": round(float((ft > 0).mean()), 4),
            "race_class_counts": out_df["race_class"].value_counts(dropna=False).to_dict(),
        }
        print("Saved raw_race_entries.parquet:", json.dumps(summary["races"], ensure_ascii=False))

    if ov_csv.exists():
        ov_df = pd.read_csv(ov_csv, dtype={"blood_id": str, "venue_code": str, "grade_code": str}, low_memory=False)
        if not ov_df.empty:
            ov_df["date"] = ov_df["date"].astype(str).str.slice(0, 10)
            if merge_only and OVERSEAS_OUT.exists():
                old_ov = pd.read_parquet(OVERSEAS_OUT)
                ov_df = pd.concat([old_ov, ov_df], ignore_index=True)
            ov_df = ov_df.drop_duplicates(subset=["date", "venue_code", "race_no", "blood_id", "horse"], keep="last")
            ov_df = ov_df.sort_values(["date", "blood_id"], kind="mergesort").reset_index(drop=True)
            ov_df.to_parquet(OVERSEAS_OUT, index=False)
            summary["overseas"] = {
                "rows": int(len(ov_df)),
                "date_min": str(ov_df["date"].min()),
                "date_max": str(ov_df["date"].max()),
            }
            print("Saved overseas_starts.parquet:", json.dumps(summary["overseas"], ensure_ascii=False))

    if wo_csv.exists():
        wo_df = pd.read_csv(wo_csv, dtype={"blood_id": str, "time": str}, low_memory=False)
        if not wo_df.empty:
            wo_df["date"] = wo_df["date"].astype(str).str.slice(0, 10)
            for c in ("t6f", "t5f", "t4f", "t3f", "t2f", "t1f", "lap4", "lap3", "lap2", "lap1"):
                wo_df[c] = pd.to_numeric(wo_df[c], errors="coerce").astype("float32")
            if merge_only and WORKOUTS_OUT.exists():
                old_wo = pd.read_parquet(WORKOUTS_OUT)
                wo_df = pd.concat([old_wo, wo_df], ignore_index=True)
            wo_df = wo_df.drop_duplicates(subset=["blood_id", "date", "time", "location", "course"], keep="last")
            wo_df = wo_df.sort_values(["blood_id", "date", "time"], kind="mergesort").reset_index(drop=True)
            wo_df.to_parquet(WORKOUTS_OUT, index=False)
            summary["workouts"] = {
                "rows": int(len(wo_df)),
                "date_min": str(wo_df["date"].min()),
                "date_max": str(wo_df["date"].max()),
                "by_course": wo_df.groupby(["location", "course"]).size().to_dict(),
            }
            print(f"Saved workouts.parquet: {len(wo_df):,} rows ({wo_df['date'].min()} 〜 {wo_df['date'].max()})")

    summary["elapsed_sec"] = round(time.time() - t0, 2)
    return summary


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--merge-only", action="store_true", help="Merge into existing Parquet files instead of replacing.")
    args = parser.parse_args()
    build_raw_from_jravan(merge_only=args.merge_only)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
