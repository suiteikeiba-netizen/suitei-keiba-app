/** Ver.60 新規5場 採用候補27コース・監査JSON由来（自動生成） */
import type { ProfileRow } from "@/lib/venue-distance-mark-profiles-ver54"

export const VENUE_DISTANCE_MARK_PROFILES_V60: Record<string, ProfileRow> = {
  "FUK_S1200": {
    label: "福島・芝1200m（右回り・小回り平坦・スパイラルカーブ）",
    hybrid: "himoOnly",
    weights: [{"atomId":"lap_slow","weight":6},{"atomId":"style_追込","weight":5},{"atomId":"sire_サンデー系","weight":4},{"atomId":"gate_in","weight":3},{"atomId":"best_time_ok","weight":2},{"atomId":"odds_7.0-14.9","weight":1}],
  },
  "FUK_S1800": {
    label: "福島・芝1800m（右回り・1角まで最短・内枠先行有利傾向）",
    hybrid: "himoOnly",
    weights: [{"atomId":"pop_10","weight":6},{"atomId":"odds_50.0+","weight":5},{"atomId":"pop_11","weight":4},{"atomId":"pop_8","weight":3},{"atomId":"style_差し","weight":2},{"atomId":"style_逃げ","weight":1}],
  },
  "FUK_D1150TS": {
    label: "福島・ダート1150m（芝スタート・超電撃戦）",
    hybrid: "full6",
    weights: [{"atomId":"pop_6","weight":6},{"atomId":"prev_win","weight":5},{"atomId":"age4p","weight":4},{"atomId":"style_逃げ","weight":3},{"atomId":"prev_10p","weight":2},{"atomId":"center_ritto","weight":1}],
  },
  "FUK_D1700": {
    label: "福島・ダート1700m（右回り・小回り4回）",
    hybrid: "full6",
    weights: [{"atomId":"dist_long","weight":6},{"atomId":"class_maiden","weight":5},{"atomId":"class_1win","weight":4},{"atomId":"prev_23","weight":3},{"atomId":"pop_10","weight":2},{"atomId":"gate_out","weight":1}],
  },
  "TKY_S1400": {
    label: "東京・芝1400m（Aコース内回り・スピード勝負）",
    hybrid: "full6",
    weights: [{"atomId":"field_small","weight":6},{"atomId":"center_ritto","weight":5},{"atomId":"sire_サンデー系","weight":4},{"atomId":"class_2win","weight":3},{"atomId":"pop_12","weight":2},{"atomId":"weight_minus","weight":1}],
  },
  "TKY_S1600": {
    label: "東京・芝1600m（Aコース／外回り・マイル）",
    hybrid: "full6",
    weights: [{"atomId":"horse_out","weight":6},{"atomId":"interval_streak","weight":5},{"atomId":"sire_ノーザンダンサー系","weight":4},{"atomId":"dist_short","weight":3},{"atomId":"farm_shadai","weight":2},{"atomId":"month_winter","weight":1}],
  },
  "TKY_S1800": {
    label: "東京・芝1800m（外回り・1ターン）",
    hybrid: "full6",
    weights: [{"atomId":"sire_ミスプロ系","weight":6},{"atomId":"course_A","weight":5},{"atomId":"style_先行","weight":4},{"atomId":"pci_high","weight":3},{"atomId":"meet_open","weight":2},{"atomId":"pop_4","weight":1}],
  },
  "TKY_S2000": {
    label: "東京・芝2000m（外回り・長い直線）",
    hybrid: "full6",
    weights: [{"atomId":"dist_short","weight":6},{"atomId":"style_差し","weight":5},{"atomId":"pci3_high","weight":4},{"atomId":"prev_49","weight":3},{"atomId":"farm_shadai","weight":2},{"atomId":"style_逃げ","weight":1}],
  },
  "TKY_S2400": {
    label: "東京・芝2400m（外回り・ジャパンカップコース）",
    hybrid: "full6",
    weights: [{"atomId":"horse_out","weight":6},{"atomId":"pop_12","weight":5},{"atomId":"weight_minus","weight":4},{"atomId":"pop_11","weight":3},{"atomId":"odds_1.0-2.9","weight":2},{"atomId":"gate_mid","weight":1}],
  },
  "TKY_D1300": {
    label: "東京・ダート1300m（直線競馬）",
    hybrid: "himoOnly",
    weights: [{"atomId":"horse_in","weight":6},{"atomId":"best_time_ok","weight":5},{"atomId":"style_先行","weight":4},{"atomId":"pop_7","weight":3},{"atomId":"pop_7_12","weight":2},{"atomId":"pop_10","weight":1}],
  },
  "TKY_D1400": {
    label: "東京・ダート1400m（短距離）",
    hybrid: "himoOnly",
    weights: [{"atomId":"pci_low","weight":6},{"atomId":"sire_ミスプロ系","weight":5},{"atomId":"month_winter","weight":4},{"atomId":"class_2win","weight":3},{"atomId":"meet_open","weight":2},{"atomId":"class_maiden","weight":1}],
  },
  "TKY_D1600": {
    label: "東京・ダート1600m",
    hybrid: "full6",
    weights: [{"atomId":"interval_streak","weight":6},{"atomId":"best_time_ok","weight":5},{"atomId":"pop_12","weight":4},{"atomId":"class_2win","weight":3},{"atomId":"prev_10p","weight":2},{"atomId":"meet_open","weight":1}],
  },
  "TKY_D2100": {
    label: "東京・ダート2100m（長距離）",
    hybrid: "himoOnly",
    weights: [{"atomId":"pop_7","weight":6},{"atomId":"pop_7_12","weight":5},{"atomId":"style_逃げ","weight":4},{"atomId":"farm_shadai","weight":3},{"atomId":"gate_mid","weight":2},{"atomId":"class_1win","weight":1}],
  },
  "NII_S1000": {
    label: "新潟・芝1000m（直線コース）",
    hybrid: "himoOnly",
    weights: [{"atomId":"bms_king","weight":6},{"atomId":"style_追込","weight":5},{"atomId":"pop_9","weight":4},{"atomId":"weight_plus","weight":3},{"atomId":"sex_m","weight":2},{"atomId":"last3f_slow","weight":1}],
  },
  "NII_S1400": {
    label: "新潟・芝1400m（右回り・ワンターン）",
    hybrid: "himoOnly",
    weights: [{"atomId":"odds_1.0-2.9","weight":6},{"atomId":"age3","weight":5},{"atomId":"meet_open","weight":4},{"atomId":"lap_high","weight":3},{"atomId":"best_time_ok","weight":2},{"atomId":"odds_50.0+","weight":1}],
  },
  "NII_S1600O": {
    label: "新潟・芝1600m（外回り・長い直線）",
    hybrid: "full6",
    weights: [{"atomId":"best_time_ok","weight":6},{"atomId":"weight_minus","weight":5},{"atomId":"pop_11","weight":4},{"atomId":"weight_plus","weight":3},{"atomId":"prev_win","weight":2},{"atomId":"pop_12","weight":1}],
  },
  "NII_S1800O": {
    label: "新潟・芝1800m（外回り・マイルコース）",
    hybrid: "himoOnly",
    weights: [{"atomId":"style_逃げ","weight":6},{"atomId":"surf_turf_in","weight":5},{"atomId":"pop_12","weight":4},{"atomId":"pop_8","weight":3},{"atomId":"age3","weight":2},{"atomId":"interval_mid","weight":1}],
  },
  "NII_D1200TS": {
    label: "新潟・ダート1200m（芝スタート）",
    hybrid: "full6",
    weights: [{"atomId":"weight_minus","weight":6},{"atomId":"interval_mid","weight":5},{"atomId":"prev_win","weight":4},{"atomId":"dist_short","weight":3},{"atomId":"pci_high","weight":2},{"atomId":"weight_plus","weight":1}],
  },
  "HAK_S1200": {
    label: "函館・芝1200m（洋芝・スプリント）",
    hybrid: "himoOnly",
    weights: [{"atomId":"sire_ミスプロ系","weight":6},{"atomId":"bw_light","weight":5},{"atomId":"pci_low","weight":4},{"atomId":"pop_12","weight":3},{"atomId":"lap_slow","weight":2},{"atomId":"pop_10","weight":1}],
  },
  "HAK_S1800": {
    label: "函館・芝1800m（洋芝・マイル／中距離）",
    hybrid: "himoOnly",
    weights: [{"atomId":"pop_11","weight":6},{"atomId":"pop_10","weight":5},{"atomId":"odds_1.0-2.9","weight":4},{"atomId":"field_large","weight":3},{"atomId":"sire_サンデー系","weight":2},{"atomId":"pci_high","weight":1}],
  },
  "HAK_D1000": {
    label: "函館・ダート1000m",
    hybrid: "himoOnly",
    weights: [{"atomId":"lap_slow","weight":6},{"atomId":"bw_heavy","weight":5},{"atomId":"weight_plus","weight":4},{"atomId":"pci3_high","weight":3},{"atomId":"meet_open","weight":2},{"atomId":"jockey_ten","weight":1}],
  },
  "HAK_D1700": {
    label: "函館・ダート1700m",
    hybrid: "himoOnly",
    weights: [{"atomId":"bw_light","weight":6},{"atomId":"prev_win","weight":5},{"atomId":"horse_in","weight":4},{"atomId":"jockey_ten","weight":3},{"atomId":"gate_in","weight":2},{"atomId":"dist_long","weight":1}],
  },
  "SAP_S1200": {
    label: "札幌・芝1200m（洋芝・スプリント）",
    hybrid: "himoOnly",
    weights: [{"atomId":"bw_heavy","weight":6},{"atomId":"pop_6","weight":5},{"atomId":"pci_high","weight":4},{"atomId":"odds_15.0-29.9","weight":3},{"atomId":"prev_win","weight":2},{"atomId":"center_miho","weight":1}],
  },
  "SAP_S1500": {
    label: "札幌・芝1500m（洋芝・マイル芝）",
    hybrid: "himoOnly",
    weights: [{"atomId":"weight_minus","weight":6},{"atomId":"bms_king","weight":5},{"atomId":"pop_11","weight":4},{"atomId":"pci3_high","weight":3},{"atomId":"surf_turf_in","weight":2},{"atomId":"pop_6","weight":1}],
  },
  "SAP_S1800": {
    label: "札幌・芝1800m（洋芝・中距離）",
    hybrid: "himoOnly",
    weights: [{"atomId":"sire_ノーザンダンサー系","weight":6},{"atomId":"gate_out","weight":5},{"atomId":"odds_15.0-29.9","weight":4},{"atomId":"horse_out","weight":3},{"atomId":"interval_mid","weight":2},{"atomId":"pop_12","weight":1}],
  },
  "SAP_S2000": {
    label: "札幌・芝2000m（洋芝・中距離）",
    hybrid: "himoOnly",
    weights: [{"atomId":"pci_low","weight":6},{"atomId":"pop_12","weight":5},{"atomId":"pop_10","weight":4},{"atomId":"pop_8","weight":3},{"atomId":"bms_king","weight":2},{"atomId":"odds_1.0-2.9","weight":1}],
  },
  "SAP_D1700": {
    label: "札幌・ダート1700m",
    hybrid: "himoOnly",
    weights: [{"atomId":"bw_heavy","weight":6},{"atomId":"pop_9","weight":5},{"atomId":"center_ritto","weight":4},{"atomId":"age4p","weight":3},{"atomId":"odds_30.0-49.9","weight":2},{"atomId":"going_稍重","weight":1}],
  },
}
