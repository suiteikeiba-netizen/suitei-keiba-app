/** Ver.54 採用候補29コース・監査JSON由来（自動生成） */
export type ProfileRow = { label: string; hybrid: "full6" | "himoOnly"; weights: { atomId: string; weight: number }[] }

export const VENUE_DISTANCE_MARK_PROFILES_V54: Record<string, ProfileRow> = {
  "KYO_S1600I": {
    label: "京都・芝1600m（内回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"sire_サンデー系","weight":6},{"atomId":"style_先行","weight":5},{"atomId":"pop_6","weight":4},{"atomId":"pop_9","weight":3},{"atomId":"odds_30.0-49.9","weight":2},{"atomId":"pci3_high","weight":1}],
  },
  "KYO_S1600O": {
    label: "京都・芝1600m（外回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"odds_15.0-29.9","weight":6},{"atomId":"interval_mid","weight":5},{"atomId":"odds_1.0-2.9","weight":4},{"atomId":"dist_short","weight":3},{"atomId":"odds_50.0+","weight":2},{"atomId":"prev_49","weight":1}],
  },
  "KYO_S1800O": {
    label: "京都・芝1800m（外回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"pop_11","weight":6},{"atomId":"sire_ミスプロ系","weight":5},{"atomId":"weight_plus","weight":4},{"atomId":"bms_king","weight":3},{"atomId":"odds_1.0-2.9","weight":2},{"atomId":"sex_m","weight":1}],
  },
  "KYO_S2000I": {
    label: "京都・芝2000m（内回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"sire_ミスプロ系","weight":6},{"atomId":"weight_minus","weight":5},{"atomId":"sire_ノーザンダンサー系","weight":4},{"atomId":"dist_short","weight":3},{"atomId":"odds_50.0+","weight":2},{"atomId":"surf_turf_in","weight":1}],
  },
  "KYO_D1400TS": {
    label: "京都・ダート1400m（芝スタート）",
    hybrid: "himoOnly",
    weights: [{"atomId":"weight_plus","weight":6},{"atomId":"month_winter","weight":5},{"atomId":"style_差し","weight":4},{"atomId":"interval_rest","weight":3},{"atomId":"jockey_ten","weight":2},{"atomId":"meet_open","weight":1}],
  },
  "KYO_D1900": {
    label: "京都・ダート1900m",
    hybrid: "himoOnly",
    weights: [{"atomId":"center_miho","weight":6},{"atomId":"pop_10","weight":5},{"atomId":"interval_streak","weight":4},{"atomId":"style_逃げ","weight":3},{"atomId":"prev_49","weight":2},{"atomId":"style_追込","weight":1}],
  },
  "NY_S1200O": {
    label: "中山・芝1200m（外回り）",
    hybrid: "full6",
    weights: [{"atomId":"lap_slow","weight":6},{"atomId":"odds_30.0-49.9","weight":5},{"atomId":"pci3_high","weight":4},{"atomId":"prev_10p","weight":3},{"atomId":"style_先行","weight":2},{"atomId":"pop_12","weight":1}],
  },
  "NY_S1600O": {
    label: "中山・芝1600m（外回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"farm_shadai","weight":6},{"atomId":"last3f_fast","weight":5},{"atomId":"pop_7","weight":4},{"atomId":"pop_7_12","weight":3},{"atomId":"sire_ノーザンダンサー系","weight":2},{"atomId":"dist_short","weight":1}],
  },
  "NY_S1800I": {
    label: "中山・芝1800m（内回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"farm_shadai","weight":6},{"atomId":"center_ritto","weight":5},{"atomId":"gate_in","weight":4},{"atomId":"horse_in","weight":3},{"atomId":"loop_in_out","weight":2},{"atomId":"sire_ノーザンダンサー系","weight":1}],
  },
  "NY_S2000I": {
    label: "中山・芝2000m（内回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"farm_shadai","weight":6},{"atomId":"pop_11","weight":5},{"atomId":"bw_heavy","weight":4},{"atomId":"field_small","weight":3},{"atomId":"prev_49","weight":2},{"atomId":"dist_long","weight":1}],
  },
  "NY_D1200TS": {
    label: "中山・ダート1200m（芝スタート）",
    hybrid: "full6",
    weights: [{"atomId":"odds_1.0-2.9","weight":6},{"atomId":"lap_high","weight":5},{"atomId":"going_稍重","weight":4},{"atomId":"going_重","weight":3},{"atomId":"sex_m","weight":2},{"atomId":"class_maiden","weight":1}],
  },
  "NY_D1800": {
    label: "中山・ダート1800m",
    hybrid: "himoOnly",
    weights: [{"atomId":"nick_sunday_king","weight":6},{"atomId":"surf_dirt_in","weight":5},{"atomId":"pop_8","weight":4},{"atomId":"center_ritto","weight":3},{"atomId":"going_重","weight":2},{"atomId":"class_1win","weight":1}],
  },
  "KOK_S1200": {
    label: "小倉・芝1200m",
    hybrid: "himoOnly",
    weights: [{"atomId":"nick_sunday_king","weight":6},{"atomId":"odds_50.0+","weight":5},{"atomId":"sire_ノーザンダンサー系","weight":4},{"atomId":"dist_long","weight":3},{"atomId":"lap_slow","weight":2},{"atomId":"pci3_high","weight":1}],
  },
  "KOK_S1800": {
    label: "小倉・芝1800m",
    hybrid: "full6",
    weights: [{"atomId":"pop_11","weight":6},{"atomId":"farm_shadai","weight":5},{"atomId":"horse_in","weight":4},{"atomId":"month_summer","weight":3},{"atomId":"class_maiden","weight":2},{"atomId":"meet_open","weight":1}],
  },
  "KOK_S2000": {
    label: "小倉・芝2000m",
    hybrid: "himoOnly",
    weights: [{"atomId":"interval_streak","weight":6},{"atomId":"weight_minus","weight":5},{"atomId":"sire_ミスプロ系","weight":4},{"atomId":"odds_30.0-49.9","weight":3},{"atomId":"horse_in","weight":2},{"atomId":"farm_shadai","weight":1}],
  },
  "KOK_D1000": {
    label: "小倉・ダート1000m",
    hybrid: "himoOnly",
    weights: [{"atomId":"surf_dirt_in","weight":6},{"atomId":"center_miho","weight":5},{"atomId":"pci_high","weight":4},{"atomId":"prev_10p","weight":3},{"atomId":"lap_slow","weight":2},{"atomId":"pop_4","weight":1}],
  },
  "HSN_S1200I": {
    label: "阪神・芝1200m（内回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"lap_slow","weight":6},{"atomId":"bms_king","weight":5},{"atomId":"odds_30.0-49.9","weight":4},{"atomId":"pop_5","weight":3},{"atomId":"bw_light","weight":2},{"atomId":"prev_23","weight":1}],
  },
  "HSN_S1600O": {
    label: "阪神・芝1600m（外回り）",
    hybrid: "full6",
    weights: [{"atomId":"sire_ノーザンダンサー系","weight":6},{"atomId":"pop_11","weight":5},{"atomId":"best_time_ok","weight":4},{"atomId":"horse_in","weight":3},{"atomId":"pop_6","weight":2},{"atomId":"odds_7.0-14.9","weight":1}],
  },
  "HSN_S1800O": {
    label: "阪神・芝1800m（外回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"surf_turf_in","weight":6},{"atomId":"pop_11","weight":5},{"atomId":"dist_long","weight":4},{"atomId":"weight_plus","weight":3},{"atomId":"prev_win","weight":2},{"atomId":"bms_king","weight":1}],
  },
  "HSN_S2000I": {
    label: "阪神・芝2000m（内回り）",
    hybrid: "himoOnly",
    weights: [{"atomId":"sire_ノーザンダンサー系","weight":6},{"atomId":"odds_50.0+","weight":5},{"atomId":"bms_king","weight":4},{"atomId":"pop_8","weight":3},{"atomId":"horse_out","weight":2},{"atomId":"odds_1.0-2.9","weight":1}],
  },
  "HSN_D1200": {
    label: "阪神・ダート1200m",
    hybrid: "himoOnly",
    weights: [{"atomId":"odds_50.0+","weight":6},{"atomId":"bw_light","weight":5},{"atomId":"sire_ミスプロ系","weight":4},{"atomId":"pop_10","weight":3},{"atomId":"pci_low","weight":2},{"atomId":"pci3_high","weight":1}],
  },
  "HSN_D1400TS": {
    label: "阪神・ダート1400m（芝スタート）",
    hybrid: "himoOnly",
    weights: [{"atomId":"bms_king","weight":6},{"atomId":"class_1win","weight":5},{"atomId":"horse_out","weight":4},{"atomId":"style_差し","weight":3},{"atomId":"going_稍重","weight":2},{"atomId":"class_maiden","weight":1}],
  },
  "HSN_D1800": {
    label: "阪神・ダート1800m",
    hybrid: "full6",
    weights: [{"atomId":"dist_short","weight":6},{"atomId":"nick_sunday_king","weight":5},{"atomId":"pci_low","weight":4},{"atomId":"pop_9","weight":3},{"atomId":"meet_open","weight":2},{"atomId":"class_1win","weight":1}],
  },
  "CKY_S1200": {
    label: "中京・芝1200m",
    hybrid: "full6",
    weights: [{"atomId":"odds_50.0+","weight":6},{"atomId":"style_逃げ","weight":5},{"atomId":"pop_8","weight":4},{"atomId":"odds_30.0-49.9","weight":3},{"atomId":"style_先行","weight":2},{"atomId":"gate_in","weight":1}],
  },
  "CKY_S1600": {
    label: "中京・芝1600m",
    hybrid: "himoOnly",
    weights: [{"atomId":"horse_in","weight":6},{"atomId":"pop_9","weight":5},{"atomId":"pop_12","weight":4},{"atomId":"dist_long","weight":3},{"atomId":"pop_7","weight":2},{"atomId":"pop_7_12","weight":1}],
  },
  "CKY_S2000": {
    label: "中京・芝2000m",
    hybrid: "full6",
    weights: [{"atomId":"odds_1.0-2.9","weight":6},{"atomId":"class_1win","weight":5},{"atomId":"pop_6","weight":4},{"atomId":"month_summer","weight":3},{"atomId":"field_large","weight":2},{"atomId":"pci_high","weight":1}],
  },
  "CKY_S2200": {
    label: "中京・芝2200m",
    hybrid: "full6",
    weights: [{"atomId":"odds_50.0+","weight":6},{"atomId":"weight_minus","weight":5},{"atomId":"pop_8","weight":4},{"atomId":"horse_in","weight":3},{"atomId":"course_BCD","weight":2},{"atomId":"class_1win","weight":1}],
  },
  "CKY_D1800": {
    label: "中京・ダート1800m",
    hybrid: "himoOnly",
    weights: [{"atomId":"sire_ミスプロ系","weight":6},{"atomId":"dist_short","weight":5},{"atomId":"pci_low","weight":4},{"atomId":"month_spring","weight":3},{"atomId":"going_稍重","weight":2},{"atomId":"jockey_ten","weight":1}],
  },
  "CKY_D1900": {
    label: "中京・ダート1900m",
    hybrid: "himoOnly",
    weights: [{"atomId":"odds_30.0-49.9","weight":6},{"atomId":"weight_minus","weight":5},{"atomId":"pop_7","weight":4},{"atomId":"pop_7_12","weight":3},{"atomId":"sex_f","weight":2},{"atomId":"pop_10","weight":1}],
  },
}

export type VenueDistanceMarkProfileIdV54 = keyof typeof VENUE_DISTANCE_MARK_PROFILES_V54
export const VENUE_DISTANCE_MARK_PROFILE_IDS_V54 = Object.keys(VENUE_DISTANCE_MARK_PROFILES_V54) as VenueDistanceMarkProfileIdV54[]
