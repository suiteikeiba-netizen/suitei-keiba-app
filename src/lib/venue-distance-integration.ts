/**
 * 京都・中山・小倉 個別距離別ベース印最適化（5コース）＆専用バッジ30個（Ver.52）
 * 阪神・中京専用バッジ20個（Ver.54）／新規5場バッジ50・ハイブリッド27（Ver.60）
 * 発走前特徴量のみ・当走脚質・place_odds 不使用（前走脚質はPIT渡し）
 */
import { TRAINER_CENTER, type Center, type CourseCode, type CourseLoop, type RunningStyle } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const VENUE_DISTANCE_MARK_PROFILE_IDS = [
  "KYO_D1400TS",
  "NY_S1200O",
  "NY_D1200TS",
  "KOK_S1200",
  "KOK_S1800",
] as const

export type VenueDistanceMarkProfileId = (typeof VENUE_DISTANCE_MARK_PROFILE_IDS)[number]

type WeightAtom = { atomId: string; weight: number }

export const VENUE_DISTANCE_MARK_PROFILES: Record<
  VenueDistanceMarkProfileId,
  { label: string; weights: WeightAtom[] }
> = {
  KYO_D1400TS: {
    label: "京都・ダート1400m（芝スタート）",
    weights: [
      { atomId: "weight_plus", weight: 6 },
      { atomId: "month_winter", weight: 5 },
      { atomId: "prev_49", weight: 4 },
      { atomId: "interval_rest", weight: 3 },
      { atomId: "jockey_ten", weight: 2 },
      { atomId: "meet_open", weight: 1 },
    ],
  },
  NY_S1200O: {
    label: "中山・芝1200m（外回り）",
    weights: [
      { atomId: "pci_high", weight: 6 },
      { atomId: "lap_slow", weight: 5 },
      { atomId: "pci3_high", weight: 4 },
      { atomId: "odds_30.0-49.9", weight: 3 },
      { atomId: "prev_10p", weight: 2 },
      { atomId: "style_先行", weight: 1 },
    ],
  },
  NY_D1200TS: {
    label: "中山・ダート1200m（芝スタート）",
    weights: [
      { atomId: "lap_high", weight: 6 },
      { atomId: "odds_1.0-2.9", weight: 5 },
      { atomId: "going_稍重", weight: 4 },
      { atomId: "going_重", weight: 3 },
      { atomId: "sex_m", weight: 2 },
      { atomId: "class_maiden", weight: 1 },
    ],
  },
  KOK_S1200: {
    label: "小倉・芝1200m",
    weights: [
      { atomId: "nick_sunday_king", weight: 6 },
      { atomId: "odds_50.0+", weight: 5 },
      { atomId: "sire_ノーザンダンサー系", weight: 4 },
      { atomId: "lap_slow", weight: 3 },
      { atomId: "dist_long", weight: 2 },
      { atomId: "lap_high", weight: 1 },
    ],
  },
  KOK_S1800: {
    label: "小倉・芝1800m",
    weights: [
      { atomId: "pop_11", weight: 6 },
      { atomId: "farm_shadai", weight: 5 },
      { atomId: "horse_in", weight: 4 },
      { atomId: "month_summer", weight: 3 },
      { atomId: "class_maiden", weight: 2 },
      { atomId: "meet_open", weight: 1 },
    ],
  },
}

export type VenueDistanceBadgeDef = {
  id: string
  segmentId: string
  venue: "京都" | "中山" | "小倉" | "阪神" | "中京" | "福島" | "東京" | "新潟" | "函館" | "札幌"
  kind: "狙い目" | "危険注意"
  label: string
  atomId: string
  displayName: string
}

/** 厳選30（京都10・中山10・小倉10） */
export const VENUE_DISTANCE_BADGES: VenueDistanceBadgeDef[] = [
  { id: "KYO_S1400I_last3f_slow", segmentId: "KYO_S1400I", venue: "京都", kind: "狙い目", label: "前走上がり3F 35.0秒超", atomId: "last3f_slow", displayName: "京都芝1400内・上がり速型" },
  { id: "KYO_S1600I_pop_11", segmentId: "KYO_S1600I", venue: "京都", kind: "狙い目", label: "11番人気", atomId: "pop_11", displayName: "京都芝1600内・11人気" },
  { id: "KYO_S1400O_pop_8", segmentId: "KYO_S1400O", venue: "京都", kind: "狙い目", label: "8番人気", atomId: "pop_8", displayName: "京都芝1400外・8人気" },
  { id: "KYO_D1900_pop_7", segmentId: "KYO_D1900", venue: "京都", kind: "狙い目", label: "7番人気", atomId: "pop_7", displayName: "京都ダ1900・7人気" },
  { id: "KYO_S2200O_sire_サンデー系", segmentId: "KYO_S2200O", venue: "京都", kind: "狙い目", label: "父系統サンデー系", atomId: "sire_サンデー系", displayName: "京都芝2200外・父サンデー系" },
  { id: "KYO_S2000I_D_style_差し", segmentId: "KYO_S2000I", venue: "京都", kind: "危険注意", label: "1-2人気×前走脚質差し", atomId: "style_差し", displayName: "京都芝2000内・1-2人気前走差し" },
  { id: "KYO_S1600O_D_field_large", segmentId: "KYO_S1600O", venue: "京都", kind: "危険注意", label: "1-2人気×多頭数14頭以上", atomId: "field_large", displayName: "京都芝1600外・1-2人気多頭数" },
  { id: "KYO_D1900_D_pop_2", segmentId: "KYO_D1900", venue: "京都", kind: "危険注意", label: "1-2人気×2番人気", atomId: "pop_2", displayName: "京都ダ1900・1-2人気2番人気帯" },
  { id: "KYO_D1800_D_dist_short", segmentId: "KYO_D1800", venue: "京都", kind: "危険注意", label: "1-2人気×距離短縮", atomId: "dist_short", displayName: "京都ダ1800・1-2人気距離短縮" },
  { id: "KYO_S2200O_D_odds_3.0-6.9", segmentId: "KYO_S2200O", venue: "京都", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "京都芝2200外・1-2人気中オッズ" },
  { id: "NY_S2200O_surf_turf_in", segmentId: "NY_S2200O", venue: "中山", kind: "狙い目", label: "芝替わり（前走ダート）", atomId: "surf_turf_in", displayName: "中山芝2200・芝替わり" },
  { id: "NY_S1800I_weight_plus", segmentId: "NY_S1800I", venue: "中山", kind: "狙い目", label: "馬体重+10kg以上", atomId: "weight_plus", displayName: "中山芝1800内・馬体重増" },
  { id: "NY_S1600O_lap_high", segmentId: "NY_S1600O", venue: "中山", kind: "狙い目", label: "前走ハイペース", atomId: "lap_high", displayName: "中山芝1600外・前走ハイ" },
  { id: "NY_S2000I_going_重", segmentId: "NY_S2000I", venue: "中山", kind: "狙い目", label: "馬場重", atomId: "going_重", displayName: "中山芝2000内・馬場重" },
  { id: "NY_S1200O_pop_11", segmentId: "NY_S1200O", venue: "中山", kind: "狙い目", label: "11番人気", atomId: "pop_11", displayName: "中山芝1200外・11人気" },
  { id: "NY_S2000I_D_center_ritto", segmentId: "NY_S2000I", venue: "中山", kind: "危険注意", label: "1-2人気×栗東所属", atomId: "center_ritto", displayName: "中山芝2000内・1-2人気栗東" },
  { id: "NY_S2500I_D_odds_3.0-6.9", segmentId: "NY_S2500I", venue: "中山", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "中山芝2500内・1-2人気中オッズ" },
  { id: "NY_S1800I_D_class_2win", segmentId: "NY_S1800I", venue: "中山", kind: "危険注意", label: "1-2人気×2勝クラス", atomId: "class_2win", displayName: "中山芝1800内・1-2人気2勝" },
  { id: "NY_D2400_D_age4p", segmentId: "NY_D2400", venue: "中山", kind: "危険注意", label: "1-2人気×4歳以上", atomId: "age4p", displayName: "中山ダ2400・1-2人気4歳上" },
  { id: "NY_D1800_D_surf_dirt_in", segmentId: "NY_D1800", venue: "中山", kind: "危険注意", label: "1-2人気×ダート替わり（前走芝）", atomId: "surf_dirt_in", displayName: "中山ダ1800・1-2人気芝替" },
  { id: "KOK_S1200_dist_long", segmentId: "KOK_S1200", venue: "小倉", kind: "狙い目", label: "距離延長", atomId: "dist_long", displayName: "小倉芝1200・距離延長" },
  { id: "KOK_S1800_best_time_ok", segmentId: "KOK_S1800", venue: "小倉", kind: "狙い目", label: "持ちタイムあり（基準比較可）", atomId: "best_time_ok", displayName: "小倉芝1800・持ちタイム" },
  { id: "KOK_S2000_pop_8", segmentId: "KOK_S2000", venue: "小倉", kind: "狙い目", label: "8番人気", atomId: "pop_8", displayName: "小倉芝2000・8人気" },
  { id: "KOK_D1000_pop_12", segmentId: "KOK_D1000", venue: "小倉", kind: "狙い目", label: "12番人気", atomId: "pop_12", displayName: "小倉ダ1000・12人気" },
  { id: "KOK_D1700_pop_6", segmentId: "KOK_D1700", venue: "小倉", kind: "狙い目", label: "6番人気", atomId: "pop_6", displayName: "小倉ダ1700・6人気" },
  { id: "KOK_D1000_D_age4p", segmentId: "KOK_D1000", venue: "小倉", kind: "危険注意", label: "1-2人気×4歳以上", atomId: "age4p", displayName: "小倉ダ1000・1-2人気4歳上" },
  { id: "KOK_D1700_D_prev_win", segmentId: "KOK_D1700", venue: "小倉", kind: "危険注意", label: "1-2人気×前走1着", atomId: "prev_win", displayName: "小倉ダ1700・1-2人気前走1着" },
  { id: "KOK_S1200_D_class_2win", segmentId: "KOK_S1200", venue: "小倉", kind: "危険注意", label: "1-2人気×2勝クラス", atomId: "class_2win", displayName: "小倉芝1200・1-2人気2勝" },
  { id: "KOK_S1800_D_style_先行", segmentId: "KOK_S1800", venue: "小倉", kind: "危険注意", label: "1-2人気×前走脚質先行", atomId: "style_先行", displayName: "小倉芝1800・1-2人気前走先行" },
  { id: "KOK_S1200_D_age4p", segmentId: "KOK_S1200", venue: "小倉", kind: "危険注意", label: "1-2人気×4歳以上", atomId: "age4p", displayName: "小倉芝1200・1-2人気4歳上" },
  { id: "HSN_S1200I_pci_low", segmentId: "HSN_S1200I", venue: "阪神", kind: "狙い目", label: "前走PCI 48未満", atomId: "pci_low", displayName: "阪神芝1200内・PCI低" },
  { id: "HSN_D2000TS_pop_7", segmentId: "HSN_D2000TS", venue: "阪神", kind: "狙い目", label: "7番人気", atomId: "pop_7", displayName: "阪神ダ2000芝スタ・7人気" },
  { id: "HSN_S1800O_prev_win", segmentId: "HSN_S1800O", venue: "阪神", kind: "狙い目", label: "前走1着", atomId: "prev_win", displayName: "阪神芝1800外・前走1着" },
  { id: "HSN_S1200I_style_逃げ", segmentId: "HSN_S1200I", venue: "阪神", kind: "狙い目", label: "前走脚質逃げ", atomId: "style_逃げ", displayName: "阪神芝1200内・前走逃げ" },
  { id: "HSN_D2000TS_prev_win", segmentId: "HSN_D2000TS", venue: "阪神", kind: "狙い目", label: "前走1着", atomId: "prev_win", displayName: "阪神ダ2000芝スタ・前走1着" },
  { id: "HSN_S2200I_D_odds_3.0-6.9", segmentId: "HSN_S2200I", venue: "阪神", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "阪神芝2200内・1-2人気中オッズ" },
  { id: "HSN_S1200I_D_field_large", segmentId: "HSN_S1200I", venue: "阪神", kind: "危険注意", label: "1-2人気×多頭数14頭以上", atomId: "field_large", displayName: "阪神芝1200内・1-2人気多頭数" },
  { id: "HSN_D1400TS_D_style_逃げ", segmentId: "HSN_D1400TS", venue: "阪神", kind: "危険注意", label: "1-2人気×前走脚質逃げ", atomId: "style_逃げ", displayName: "阪神ダ1400芝スタ・1-2人気前走逃げ" },
  { id: "HSN_S1400I_D_loop_in_out", segmentId: "HSN_S1400I", venue: "阪神", kind: "危険注意", label: "1-2人気×内回り替わり（前走外回り）", atomId: "loop_in_out", displayName: "阪神芝1400内・1-2人気外回替" },
  { id: "HSN_S2000I_D_field_large", segmentId: "HSN_S2000I", venue: "阪神", kind: "危険注意", label: "1-2人気×多頭数14頭以上", atomId: "field_large", displayName: "阪神芝2000内・1-2人気多頭数" },
  { id: "CKY_D1200_pop_9", segmentId: "CKY_D1200", venue: "中京", kind: "狙い目", label: "9番人気", atomId: "pop_9", displayName: "中京ダ1200・9人気" },
  { id: "CKY_S2200_sire_サンデー系", segmentId: "CKY_S2200", venue: "中京", kind: "狙い目", label: "父系統サンデー系", atomId: "sire_サンデー系", displayName: "中京芝2200・父サンデー系" },
  { id: "CKY_S1200_bw_heavy", segmentId: "CKY_S1200", venue: "中京", kind: "狙い目", label: "馬体重500kg以上", atomId: "bw_heavy", displayName: "中京芝1200・馬体重重" },
  { id: "CKY_S1200_pop_8", segmentId: "CKY_S1200", venue: "中京", kind: "狙い目", label: "8番人気", atomId: "pop_8", displayName: "中京芝1200・8人気" },
  { id: "CKY_D1200_field_small", segmentId: "CKY_D1200", venue: "中京", kind: "狙い目", label: "少頭数10頭以下", atomId: "field_small", displayName: "中京ダ1200・少頭数" },
  { id: "CKY_D1800_D_surf_dirt_in", segmentId: "CKY_D1800", venue: "中京", kind: "危険注意", label: "1-2人気×ダート替わり（前走芝）", atomId: "surf_dirt_in", displayName: "中京ダ1800・1-2人気芝替" },
  { id: "CKY_S2200_D_odds_3.0-6.9", segmentId: "CKY_S2200", venue: "中京", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "中京芝2200・1-2人気中オッズ" },
  { id: "CKY_S1600_D_age4p", segmentId: "CKY_S1600", venue: "中京", kind: "危険注意", label: "1-2人気×4歳以上", atomId: "age4p", displayName: "中京芝1600・1-2人気4歳上" },
  { id: "CKY_D1900_D_pop_2", segmentId: "CKY_D1900", venue: "中京", kind: "危険注意", label: "1-2人気×2番人気", atomId: "pop_2", displayName: "中京ダ1900・1-2人気2番人気帯" },
  { id: "CKY_D1400TS_D_dist_short", segmentId: "CKY_D1400TS", venue: "中京", kind: "危険注意", label: "1-2人気×距離短縮", atomId: "dist_short", displayName: "中京ダ1400芝スタ・1-2人気距離短縮" },
  { id: "FUK_S2600_surf_turf_in", segmentId: "FUK_S2600", venue: "福島", kind: "狙い目", label: "芝替わり（前走ダート）", atomId: "surf_turf_in", displayName: "福島芝2600・芝替わり" },
  { id: "FUK_S2600_bw_light", segmentId: "FUK_S2600", venue: "福島", kind: "狙い目", label: "馬体重440kg未満", atomId: "bw_light", displayName: "福島芝2600・馬体重軽" },
  { id: "FUK_S2600_class_maiden", segmentId: "FUK_S2600", venue: "福島", kind: "狙い目", label: "未勝利", atomId: "class_maiden", displayName: "福島芝2600・未勝利" },
  { id: "FUK_S1800_pop_11", segmentId: "FUK_S1800", venue: "福島", kind: "狙い目", label: "11番人気", atomId: "pop_11", displayName: "福島芝1800・11人気" },
  { id: "FUK_S2600_odds_50.0+", segmentId: "FUK_S2600", venue: "福島", kind: "狙い目", label: "単勝50.0+倍", atomId: "odds_50.0+", displayName: "福島芝2600・大穴帯" },
  { id: "FUK_S1200_D_pci_high", segmentId: "FUK_S1200", venue: "福島", kind: "危険注意", label: "1-2人気×前走PCI 52以上", atomId: "pci_high", displayName: "福島芝1200・1-2人気PCI高" },
  { id: "FUK_S1200_D_style_差し", segmentId: "FUK_S1200", venue: "福島", kind: "危険注意", label: "1-2人気×前走脚質差し", atomId: "style_差し", displayName: "福島芝1200・1-2人気前走差し" },
  { id: "FUK_S1800_D_horse_out", segmentId: "FUK_S1800", venue: "福島", kind: "危険注意", label: "1-2人気×馬番12以上（大外）", atomId: "horse_out", displayName: "福島芝1800・1-2人気大外" },
  { id: "FUK_S1200_D_spidx_hi", segmentId: "FUK_S1200", venue: "福島", kind: "危険注意", label: "1-2人気×前走スピード指数72以上", atomId: "spidx_hi", displayName: "福島芝1200・1-2人気SI高" },
  { id: "FUK_S1200_D_pci3_high", segmentId: "FUK_S1200", venue: "福島", kind: "危険注意", label: "1-2人気×前走PCI3 52以上", atomId: "pci3_high", displayName: "福島芝1200・1-2人気PCI3高" },
  { id: "TKY_D1300_meet_final", segmentId: "TKY_D1300", venue: "東京", kind: "狙い目", label: "最終週（10日目以降）", atomId: "meet_final", displayName: "東京ダ1300・最終週" },
  { id: "TKY_D1300_pci_low", segmentId: "TKY_D1300", venue: "東京", kind: "狙い目", label: "前走PCI 48未満", atomId: "pci_low", displayName: "東京ダ1300・PCI低" },
  { id: "TKY_D1300_style_先行", segmentId: "TKY_D1300", venue: "東京", kind: "狙い目", label: "前走脚質先行", atomId: "style_先行", displayName: "東京ダ1300・前走先行" },
  { id: "TKY_S2400_pop_11", segmentId: "TKY_S2400", venue: "東京", kind: "狙い目", label: "11番人気", atomId: "pop_11", displayName: "東京芝2400・11人気" },
  { id: "TKY_S1400_prev_win", segmentId: "TKY_S1400", venue: "東京", kind: "狙い目", label: "前走1着", atomId: "prev_win", displayName: "東京芝1400・前走1着" },
  { id: "TKY_S1400_D_class_3win", segmentId: "TKY_S1400", venue: "東京", kind: "危険注意", label: "1-2人気×3勝クラス", atomId: "class_3win", displayName: "東京芝1400・1-2人気3勝" },
  { id: "TKY_D1300_D_pop_2", segmentId: "TKY_D1300", venue: "東京", kind: "危険注意", label: "1-2人気×2番人気", atomId: "pop_2", displayName: "東京ダ1300・1-2人気2番" },
  { id: "TKY_S1800_D_class_open", segmentId: "TKY_S1800", venue: "東京", kind: "危険注意", label: "1-2人気×OP以上", atomId: "class_open", displayName: "東京芝1800・1-2人気OP" },
  { id: "TKY_S1400_D_pop_2", segmentId: "TKY_S1400", venue: "東京", kind: "危険注意", label: "1-2人気×2番人気", atomId: "pop_2", displayName: "東京芝1400・1-2人気2番" },
  { id: "TKY_D1300_D_odds_3.0-6.9", segmentId: "TKY_D1300", venue: "東京", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "東京ダ1300・1-2人気中オッズ" },
  { id: "NII_S1200_gate_out", segmentId: "NII_S1200", venue: "新潟", kind: "狙い目", label: "枠7-8（外枠）", atomId: "gate_out", displayName: "新潟芝1200・外枠" },
  { id: "NII_D1200TS_weight_minus", segmentId: "NII_D1200TS", venue: "新潟", kind: "狙い目", label: "馬体重-10kg以下", atomId: "weight_minus", displayName: "新潟ダ1200芝スタ・馬体重減" },
  { id: "NII_S1000_pop_10", segmentId: "NII_S1000", venue: "新潟", kind: "狙い目", label: "10番人気", atomId: "pop_10", displayName: "新潟芝1000・10人気" },
  { id: "NII_S1600O_pop_11", segmentId: "NII_S1600O", venue: "新潟", kind: "狙い目", label: "11番人気", atomId: "pop_11", displayName: "新潟芝1600外・11人気" },
  { id: "NII_D1200TS_interval_streak", segmentId: "NII_D1200TS", venue: "新潟", kind: "狙い目", label: "連闘", atomId: "interval_streak", displayName: "新潟ダ1200芝スタ・連闘" },
  { id: "NII_S2200_D_odds_3.0-6.9", segmentId: "NII_S2200", venue: "新潟", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "新潟芝2200・1-2人気中オッズ" },
  { id: "NII_S1600O_D_gate_out", segmentId: "NII_S1600O", venue: "新潟", kind: "危険注意", label: "1-2人気×枠7-8（外枠）", atomId: "gate_out", displayName: "新潟芝1600外・1-2人気外枠" },
  { id: "NII_S2000I_D_pop_2", segmentId: "NII_S2000I", venue: "新潟", kind: "危険注意", label: "1-2人気×2番人気", atomId: "pop_2", displayName: "新潟芝2000内・1-2人気2番" },
  { id: "NII_S1000_D_pop_2", segmentId: "NII_S1000", venue: "新潟", kind: "危険注意", label: "1-2人気×2番人気", atomId: "pop_2", displayName: "新潟芝1000・1-2人気2番" },
  { id: "NII_S1800O_D_prev_49", segmentId: "NII_S1800O", venue: "新潟", kind: "危険注意", label: "1-2人気×前走4-9着", atomId: "prev_49", displayName: "新潟芝1800外・1-2人気前走4-9着" },
  { id: "HAK_S2000_odds_50.0+", segmentId: "HAK_S2000", venue: "函館", kind: "狙い目", label: "単勝50.0+倍", atomId: "odds_50.0+", displayName: "函館芝2000・大穴帯" },
  { id: "HAK_D1700_pop_12", segmentId: "HAK_D1700", venue: "函館", kind: "狙い目", label: "12番人気", atomId: "pop_12", displayName: "函館ダ1700・12人気" },
  { id: "HAK_S2600_meet_final", segmentId: "HAK_S2600", venue: "函館", kind: "狙い目", label: "最終週（10日目以降）", atomId: "meet_final", displayName: "函館芝2600・最終週" },
  { id: "HAK_D1700_pci_low", segmentId: "HAK_D1700", venue: "函館", kind: "狙い目", label: "前走PCI 48未満", atomId: "pci_low", displayName: "函館ダ1700・PCI低" },
  { id: "HAK_S1800_odds_30.0-49.9", segmentId: "HAK_S1800", venue: "函館", kind: "狙い目", label: "単勝30.0-49.9倍", atomId: "odds_30.0-49.9", displayName: "函館芝1800・中穴帯" },
  { id: "HAK_S1200_D_style_差し", segmentId: "HAK_S1200", venue: "函館", kind: "危険注意", label: "1-2人気×前走脚質差し", atomId: "style_差し", displayName: "函館芝1200・1-2人気前走差し" },
  { id: "HAK_S1200_D_prev_win", segmentId: "HAK_S1200", venue: "函館", kind: "危険注意", label: "1-2人気×前走1着", atomId: "prev_win", displayName: "函館芝1200・1-2人気前走1着" },
  { id: "HAK_S1800_D_field_large", segmentId: "HAK_S1800", venue: "函館", kind: "危険注意", label: "1-2人気×多頭数14頭以上", atomId: "field_large", displayName: "函館芝1800・1-2人気多頭数" },
  { id: "HAK_D1700_D_odds_3.0-6.9", segmentId: "HAK_D1700", venue: "函館", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "函館ダ1700・1-2人気中オッズ" },
  { id: "HAK_S1800_D_odds_3.0-6.9", segmentId: "HAK_S1800", venue: "函館", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "函館芝1800・1-2人気中オッズ" },
  { id: "SAP_S2000_prev_win", segmentId: "SAP_S2000", venue: "札幌", kind: "狙い目", label: "前走1着", atomId: "prev_win", displayName: "札幌芝2000・前走1着" },
  { id: "SAP_S2000_pop_10", segmentId: "SAP_S2000", venue: "札幌", kind: "狙い目", label: "10番人気", atomId: "pop_10", displayName: "札幌芝2000・10人気" },
  { id: "SAP_D1000_best_time_ok", segmentId: "SAP_D1000", venue: "札幌", kind: "狙い目", label: "持ちタイムあり（基準比較可）", atomId: "best_time_ok", displayName: "札幌ダ1000・持ちタイム" },
  { id: "SAP_D1000_pci_low", segmentId: "SAP_D1000", venue: "札幌", kind: "狙い目", label: "前走PCI 48未満", atomId: "pci_low", displayName: "札幌ダ1000・PCI低" },
  { id: "SAP_S1500_pci_high", segmentId: "SAP_S1500", venue: "札幌", kind: "狙い目", label: "前走PCI 52以上", atomId: "pci_high", displayName: "札幌芝1500・PCI高" },
  { id: "SAP_D1000_D_odds_3.0-6.9", segmentId: "SAP_D1000", venue: "札幌", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "札幌ダ1000・1-2人気中オッズ" },
  { id: "SAP_S1200_D_interval_mid", segmentId: "SAP_S1200", venue: "札幌", kind: "危険注意", label: "1-2人気×中1-3週", atomId: "interval_mid", displayName: "札幌芝1200・1-2人気中1-3週" },
  { id: "SAP_S1800_D_odds_3.0-6.9", segmentId: "SAP_S1800", venue: "札幌", kind: "危険注意", label: "1-2人気×単勝3.0-6.9倍", atomId: "odds_3.0-6.9", displayName: "札幌芝1800・1-2人気中オッズ" },
  { id: "SAP_S1200_D_class_1win", segmentId: "SAP_S1200", venue: "札幌", kind: "危険注意", label: "1-2人気×1勝クラス", atomId: "class_1win", displayName: "札幌芝1200・1-2人気1勝" },
  { id: "SAP_D1700_D_style_逃げ", segmentId: "SAP_D1700", venue: "札幌", kind: "危険注意", label: "1-2人気×前走脚質逃げ", atomId: "style_逃げ", displayName: "札幌ダ1700・1-2人気前走逃げ" },
]

export type VenueDistanceCtx = {
  race: UpcomingRace
  horse: UpcomingHorse
  pitPrevRunningStyle: RunningStyle | null
  pitPrevLoop?: CourseLoop | null
  sireLine?: string | null
  farm?: string | null
  prevLapType?: "ハイペース" | "ミドルペース" | "スローペース" | null
  prevLast3fSec?: number | null
  center?: string | null
}

function turfStartKyoto(venue: string, surface: string, distance: number) {
  return venue === "京都" && surface === "ダート" && distance === 1400
}

function turfStartNakayama(venue: string, surface: string, distance: number) {
  return venue === "中山" && surface === "ダート" && distance === 1200
}

function kyotoLoop(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "京都" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 2000) return "内"
  if (d === 1400 || d === 1600) return "内"
  if (d === 1800 || d === 2200 || d === 2400 || d >= 3000) return "外"
  return null
}

function nakayamaLoop(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "中山" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 1600 || d === 2200) return "外"
  if (d === 1800 || d === 2000 || d === 2500 || d === 3600) return "内"
  return "内"
}

function hanshinLoop(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "阪神" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 1400 || d === 2000 || d === 2200) return "内"
  if (d === 1600 || d === 1800 || d === 2400 || d === 2600 || d === 3000 || d === 3200) return "外"
  return null
}

function turfStartHanshin(surface: string, distance: number) {
  return surface === "ダート" && (distance === 1400 || distance === 2000)
}

function turfStartChukyo(surface: string, distance: number) {
  return surface === "ダート" && distance === 1400
}

function turfStartFukushima(surface: string, distance: number) {
  return surface === "ダート" && distance === 1150
}

function turfStartNiigata(surface: string, distance: number) {
  return surface === "ダート" && distance === 1200
}

function niigataLoop(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "新潟" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 2000) return "内"
  if (d === 1600 || d === 1800) return "外"
  return null
}

function effectiveLoop(race: UpcomingRace): "内" | "外" | null {
  return kyotoLoop(race) ?? nakayamaLoop(race) ?? hanshinLoop(race) ?? niigataLoop(race)
}

function parseCourseCode(label: string): CourseCode | null {
  const parts = label.split("||").map((p) => p.trim())
  const code = (parts[5] ?? "").toUpperCase()
  return code === "A" || code === "B" || code === "C" || code === "D" ? code : null
}

function monthOf(date: string) {
  return Number.parseInt(date.slice(5, 7), 10) || 0
}

function oddsBand(odds: number) {
  if (odds < 3) return "1.0-2.9"
  if (odds < 7) return "3.0-6.9"
  if (odds < 15) return "7.0-14.9"
  if (odds < 30) return "15.0-29.9"
  if (odds < 50) return "30.0-49.9"
  return "50.0+"
}

function raceClassKey(race: UpcomingRace): string {
  return `${race.raceCondition ?? ""} ${race.raceName ?? ""}`.normalize("NFKC")
}

function fieldSizeOf(race: UpcomingRace) {
  return race.horses.filter((h) => !h.scratched && h.number > 0).length
}

const SEGMENT_MATCH: Record<string, (race: UpcomingRace) => boolean> = {
  KYO_D1400TS: (r) => r.venue === "京都" && r.surface === "ダート" && r.distance === 1400 && turfStartKyoto(r.venue, r.surface, r.distance),
  NY_S1200O: (r) => r.venue === "中山" && r.surface === "芝" && r.distance === 1200 && effectiveLoop(r) === "外",
  NY_D1200TS: (r) => r.venue === "中山" && r.surface === "ダート" && r.distance === 1200 && turfStartNakayama(r.venue, r.surface, r.distance),
  KOK_S1200: (r) => r.venue === "小倉" && r.surface === "芝" && r.distance === 1200,
  KOK_S1800: (r) => r.venue === "小倉" && r.surface === "芝" && r.distance === 1800,
  KYO_S1400I: (r) => r.venue === "京都" && r.surface === "芝" && r.distance === 1400 && effectiveLoop(r) === "内",
  KYO_S1600I: (r) => r.venue === "京都" && r.surface === "芝" && r.distance === 1600 && effectiveLoop(r) === "内",
  KYO_S1400O: (r) => r.venue === "京都" && r.surface === "芝" && r.distance === 1400 && effectiveLoop(r) === "外",
  KYO_D1900: (r) => r.venue === "京都" && r.surface === "ダート" && r.distance === 1900,
  KYO_S2200O: (r) => r.venue === "京都" && r.surface === "芝" && r.distance === 2200 && effectiveLoop(r) === "外",
  KYO_S2000I: (r) => r.venue === "京都" && r.surface === "芝" && r.distance === 2000 && effectiveLoop(r) === "内",
  KYO_S1600O: (r) => r.venue === "京都" && r.surface === "芝" && r.distance === 1600 && effectiveLoop(r) === "外",
  KYO_D1800: (r) => r.venue === "京都" && r.surface === "ダート" && r.distance === 1800,
  NY_S2200O: (r) => r.venue === "中山" && r.surface === "芝" && r.distance === 2200 && effectiveLoop(r) === "外",
  NY_S1800I: (r) => r.venue === "中山" && r.surface === "芝" && r.distance === 1800 && effectiveLoop(r) === "内",
  NY_S1600O: (r) => r.venue === "中山" && r.surface === "芝" && r.distance === 1600 && effectiveLoop(r) === "外",
  NY_S2000I: (r) => r.venue === "中山" && r.surface === "芝" && r.distance === 2000 && effectiveLoop(r) === "内",
  NY_S2500I: (r) => r.venue === "中山" && r.surface === "芝" && r.distance === 2500 && effectiveLoop(r) === "内",
  NY_D2400: (r) => r.venue === "中山" && r.surface === "ダート" && (r.distance === 2400 || r.distance === 2500),
  NY_D1800: (r) => r.venue === "中山" && r.surface === "ダート" && r.distance === 1800,
  KOK_S2000: (r) => r.venue === "小倉" && r.surface === "芝" && r.distance === 2000,
  KOK_D1000: (r) => r.venue === "小倉" && r.surface === "ダート" && r.distance === 1000,
  KOK_D1700: (r) => r.venue === "小倉" && r.surface === "ダート" && r.distance === 1700,
  HSN_S1200I: (r) => r.venue === "阪神" && r.surface === "芝" && r.distance === 1200 && hanshinLoop(r) === "内",
  HSN_S1400I: (r) => r.venue === "阪神" && r.surface === "芝" && r.distance === 1400 && hanshinLoop(r) === "内",
  HSN_S1800O: (r) => r.venue === "阪神" && r.surface === "芝" && r.distance === 1800 && hanshinLoop(r) === "外",
  HSN_S2000I: (r) => r.venue === "阪神" && r.surface === "芝" && r.distance === 2000 && hanshinLoop(r) === "内",
  HSN_S2200I: (r) => r.venue === "阪神" && r.surface === "芝" && r.distance === 2200 && hanshinLoop(r) === "内",
  HSN_D1400TS: (r) => r.venue === "阪神" && r.surface === "ダート" && r.distance === 1400 && turfStartHanshin(r.surface, r.distance),
  HSN_D2000TS: (r) => r.venue === "阪神" && r.surface === "ダート" && r.distance === 2000 && turfStartHanshin(r.surface, r.distance),
  CKY_S1200: (r) => r.venue === "中京" && r.surface === "芝" && r.distance === 1200,
  CKY_S1600: (r) => r.venue === "中京" && r.surface === "芝" && r.distance === 1600,
  CKY_S2200: (r) => r.venue === "中京" && r.surface === "芝" && r.distance === 2200,
  CKY_D1200: (r) => r.venue === "中京" && r.surface === "ダート" && r.distance === 1200,
  CKY_D1400TS: (r) => r.venue === "中京" && r.surface === "ダート" && r.distance === 1400 && turfStartChukyo(r.surface, r.distance),
  CKY_D1800: (r) => r.venue === "中京" && r.surface === "ダート" && r.distance === 1800,
  CKY_D1900: (r) => r.venue === "中京" && r.surface === "ダート" && r.distance === 1900,
  FUK_S1200: (r) => r.venue === "福島" && r.surface === "芝" && r.distance === 1200,
  FUK_S1800: (r) => r.venue === "福島" && r.surface === "芝" && r.distance === 1800,
  FUK_S2600: (r) => r.venue === "福島" && r.surface === "芝" && r.distance === 2600,
  FUK_D1150TS: (r) => r.venue === "福島" && r.surface === "ダート" && r.distance === 1150 && turfStartFukushima(r.surface, r.distance),
  FUK_D1700: (r) => r.venue === "福島" && r.surface === "ダート" && r.distance === 1700,
  TKY_S1400: (r) => r.venue === "東京" && r.surface === "芝" && r.distance === 1400,
  TKY_S1600: (r) => r.venue === "東京" && r.surface === "芝" && r.distance === 1600,
  TKY_S1800: (r) => r.venue === "東京" && r.surface === "芝" && r.distance === 1800,
  TKY_S2000: (r) => r.venue === "東京" && r.surface === "芝" && r.distance === 2000,
  TKY_S2400: (r) => r.venue === "東京" && r.surface === "芝" && r.distance === 2400,
  TKY_D1300: (r) => r.venue === "東京" && r.surface === "ダート" && r.distance === 1300,
  TKY_D1400: (r) => r.venue === "東京" && r.surface === "ダート" && r.distance === 1400,
  TKY_D1600: (r) => r.venue === "東京" && r.surface === "ダート" && r.distance === 1600,
  TKY_D2100: (r) => r.venue === "東京" && r.surface === "ダート" && r.distance === 2100,
  NII_S1000: (r) => r.venue === "新潟" && r.surface === "芝" && r.distance === 1000,
  NII_S1200: (r) => r.venue === "新潟" && r.surface === "芝" && r.distance === 1200,
  NII_S1400: (r) => r.venue === "新潟" && r.surface === "芝" && r.distance === 1400,
  NII_S1600O: (r) => r.venue === "新潟" && r.surface === "芝" && r.distance === 1600 && niigataLoop(r) === "外",
  NII_S1800O: (r) => r.venue === "新潟" && r.surface === "芝" && r.distance === 1800 && niigataLoop(r) === "外",
  NII_S2000I: (r) => r.venue === "新潟" && r.surface === "芝" && r.distance === 2000 && niigataLoop(r) === "内",
  NII_S2200: (r) => r.venue === "新潟" && r.surface === "芝" && r.distance === 2200,
  NII_D1200TS: (r) => r.venue === "新潟" && r.surface === "ダート" && r.distance === 1200 && turfStartNiigata(r.surface, r.distance),
  HAK_S1200: (r) => r.venue === "函館" && r.surface === "芝" && r.distance === 1200,
  HAK_S1800: (r) => r.venue === "函館" && r.surface === "芝" && r.distance === 1800,
  HAK_S2000: (r) => r.venue === "函館" && r.surface === "芝" && r.distance === 2000,
  HAK_S2600: (r) => r.venue === "函館" && r.surface === "芝" && r.distance === 2600,
  HAK_D1000: (r) => r.venue === "函館" && r.surface === "ダート" && r.distance === 1000,
  HAK_D1700: (r) => r.venue === "函館" && r.surface === "ダート" && r.distance === 1700,
  SAP_S1200: (r) => r.venue === "札幌" && r.surface === "芝" && r.distance === 1200,
  SAP_S1500: (r) => r.venue === "札幌" && r.surface === "芝" && r.distance === 1500,
  SAP_S1800: (r) => r.venue === "札幌" && r.surface === "芝" && r.distance === 1800,
  SAP_S2000: (r) => r.venue === "札幌" && r.surface === "芝" && r.distance === 2000,
  SAP_D1000: (r) => r.venue === "札幌" && r.surface === "ダート" && r.distance === 1000,
  SAP_D1700: (r) => r.venue === "札幌" && r.surface === "ダート" && r.distance === 1700,
}

export function resolveVenueDistanceSegmentId(race: UpcomingRace): string | null {
  for (const id of VENUE_DISTANCE_MARK_PROFILE_IDS) {
    if (SEGMENT_MATCH[id]?.(race)) return id
  }
  return null
}

export function resolveVenueDistanceSegmentIdForBadge(segmentId: string, race: UpcomingRace): boolean {
  return SEGMENT_MATCH[segmentId]?.(race) ?? false
}

export function evaluateVenueDistanceAtom(atomId: string, ctx: VenueDistanceCtx): boolean {
  const { race, horse, pitPrevRunningStyle } = ctx
  const loop = effectiveLoop(race)
  const cls = raceClassKey(race)
  const m = monthOf(race.meetingDate)
  const fs = fieldSizeOf(race)
  const going = race.trackCondition
  const odds = horse.winOdds
  const pop = horse.popularity
  const pitStyle = pitPrevRunningStyle

  switch (atomId) {
    case "weight_plus":
      return (horse.bodyWeightDiff ?? 0) >= 10
    case "month_winter":
      return m === 1 || m === 2
    case "month_summer":
      return m === 7 || m === 8
    case "prev_49":
      return horse.prevFinish !== null && horse.prevFinish >= 4 && horse.prevFinish <= 9
    case "prev_10p":
      return horse.prevFinish !== null && horse.prevFinish >= 10
    case "prev_win":
      return horse.prevFinish === 1
    case "interval_rest":
      return horse.interval === "休み明け"
    case "jockey_ten":
      return horse.rideStreak === "テン乗り"
    case "meet_open":
      return (race.meetingDay ?? 99) <= 3
    case "pci_high":
      return typeof horse.prevPci === "number" && horse.prevPci >= 52
    case "pci3_high":
      return typeof horse.prevPci === "number" && horse.prevPci >= 52
    case "lap_slow":
      return ctx.prevLapType === "スローペース"
    case "lap_high":
      return ctx.prevLapType === "ハイペース"
    case "odds_30.0-49.9":
      return oddsBand(odds) === "30.0-49.9"
    case "odds_1.0-2.9":
      return oddsBand(odds) === "1.0-2.9"
    case "odds_3.0-6.9":
      return oddsBand(odds) === "3.0-6.9"
    case "odds_50.0+":
      return oddsBand(odds) === "50.0+"
    case "style_先行":
      return pitStyle === "先行"
    case "style_差し":
      return pitStyle === "差し"
    case "going_稍重":
      return going === "稍重"
    case "going_重":
      return going === "重"
    case "sex_m":
      return horse.sex === "牡"
    case "class_maiden":
      return cls.includes("未勝利")
    case "class_2win":
      return cls.includes("2勝")
    case "nick_sunday_king":
      return ctx.sireLine === "サンデー系" && horse.broodmareSireLine === "キングカメハメハ系"
    case "sire_ノーザンダンサー系":
      return ctx.sireLine === "ノーザンダンサー系"
    case "sire_サンデー系":
      return ctx.sireLine === "サンデー系"
    case "dist_long":
      return horse.distanceChange === "距離延長"
    case "dist_short":
      return horse.distanceChange === "距離短縮"
    case "pop_11":
      return pop === 11
    case "pop_8":
      return pop === 8
    case "pop_7":
      return pop === 7
    case "pop_6":
      return pop === 6
    case "pop_12":
      return pop === 12
    case "pop_2":
      return pop === 2
    case "farm_shadai":
      return (ctx.farm ?? "").includes("社台")
    case "horse_in":
      return horse.number <= 2
    case "best_time_ok":
      return typeof horse.bestCourseTimeSec === "number" && horse.bestCourseTimeSec > 0
    case "surf_turf_in":
      return race.surface === "芝" && horse.prevSurface === "ダート"
    case "surf_dirt_in":
      return race.surface === "ダート" && horse.prevSurface === "芝"
    case "field_large":
      return fs >= 14
    case "center_ritto": {
      const tr = ctx.horse.trainer.trim()
      return Boolean(tr && (TRAINER_CENTER as Record<string, Center>)[tr] === "栗東")
    }
    case "age4p":
      return horse.age >= 4
    case "last3f_slow":
      return typeof ctx.prevLast3fSec === "number" && ctx.prevLast3fSec > 35
    case "spidx_lo":
      return typeof horse.prevSpeedIndex === "number" && horse.prevSpeedIndex <= 64
    case "pci_low":
      return typeof horse.prevPci === "number" && horse.prevPci < 48
    case "pop_9":
      return pop === 9
    case "pop_5":
      return pop === 5
    case "pop_10":
      return pop === 10
    case "field_small":
      return fieldSizeOf(race) <= 10
    case "style_逃げ":
      return pitPrevRunningStyle === "逃げ"
    case "loop_in_out":
      return loop === "内" && ctx.pitPrevLoop === "外"
    case "horse_out":
      return horse.number >= 12
    case "gate_out":
      return horse.gate === 7 || horse.gate === 8
    case "meet_final":
      return (race.meetingDay ?? 0) >= 10
    case "spidx_hi":
      return typeof horse.prevSpeedIndex === "number" && horse.prevSpeedIndex >= 72
    case "weight_minus":
      return (horse.bodyWeightDiff ?? 0) <= -10
    case "interval_streak":
      return horse.interval === "連闘"
    case "interval_mid":
      return horse.interval === "中1週" || horse.interval === "中2週" || horse.interval === "中3週"
    case "bw_light":
      return (horse.bodyWeight ?? 0) > 0 && (horse.bodyWeight ?? 0) < 440
    case "class_1win":
      return cls.includes("1勝")
    case "class_3win":
      return cls.includes("3勝")
    case "class_open":
      return cls.includes("OP") || cls.includes("重賞") || cls.includes("G")
    case "style_追込":
      return pitStyle === "追込"
    case "odds_15.0-29.9":
      return oddsBand(odds) === "15.0-29.9"
    case "odds_7.0-14.9":
      return oddsBand(odds) === "7.0-14.9"
    case "prev_23":
      return horse.prevFinish !== null && horse.prevFinish >= 2 && horse.prevFinish <= 3
    default:
      return false
  }
}

export function computeVenueDistanceMarkScore(
  race: UpcomingRace,
  ctx: VenueDistanceCtx
): { segmentId: VenueDistanceMarkProfileId; score: number } | null {
  const segmentId = resolveVenueDistanceSegmentId(race) as VenueDistanceMarkProfileId | null
  if (!segmentId || !(segmentId in VENUE_DISTANCE_MARK_PROFILES)) return null
  const profile = VENUE_DISTANCE_MARK_PROFILES[segmentId]
  let score = 0
  for (const w of profile.weights) {
    if (evaluateVenueDistanceAtom(w.atomId, ctx)) score += w.weight
  }
  return { segmentId, score }
}

/** 個別距離印最適化の winLogit / placeLogit 加点（5コースのみ） */
export function venueDistanceMarkLogitBoost(race: UpcomingRace, ctx: VenueDistanceCtx): number {
  const hit = computeVenueDistanceMarkScore(race, ctx)
  if (!hit || hit.score <= 0) return 0
  return hit.score * 0.045
}

export type VenueDistanceStatBadge = {
  id: string
  label: string
  tone: "hot" | "danger"
  detail: string
}

export function collectVenueDistanceStatBadges(ctx: VenueDistanceCtx): VenueDistanceStatBadge[] {
  const out: VenueDistanceStatBadge[] = []
  for (const def of VENUE_DISTANCE_BADGES) {
    if (def.venue !== ctx.race.venue) continue
    if (!resolveVenueDistanceSegmentIdForBadge(def.segmentId, ctx.race)) continue
    if (!evaluateVenueDistanceAtom(def.atomId, ctx)) continue
    if (def.kind === "危険注意") {
      if (ctx.horse.popularity > 2) continue
      out.push({
        id: def.id,
        label: def.displayName,
        tone: "danger",
        detail: def.label,
      })
    } else {
      out.push({
        id: def.id,
        label: def.displayName,
        tone: "hot",
        detail: def.label,
      })
    }
  }
  return out.slice(0, 2)
}