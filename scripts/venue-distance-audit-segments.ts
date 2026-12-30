/**
 * 調査専用: 全5場 個別距離55セグメント定義（京都14・中山10・小倉8・阪神13・中京10）
 */
import type { RaceEntry, CourseLoop } from "../src/lib/types"
import {
  resolveHanshinEffectiveLoop,
  resolveKyotoEffectiveLoop,
  resolveNakayamaEffectiveLoop,
} from "../src/lib/zero-base-engine"

export type VenueDistanceSegment = {
  id: string
  venue: "京都" | "中山" | "小倉" | "阪神" | "中京"
  label: string
  match: (head: RaceEntry, horses: RaceEntry[]) => boolean
}

function kyotoLoop(head: RaceEntry, horses: RaceEntry[]) {
  return resolveKyotoEffectiveLoop({
    venue: "京都",
    surface: head.surface,
    distance: head.distance,
    courseLoop: head.loop,
  })
}

function nakayamaLoop(head: RaceEntry, horses: RaceEntry[]) {
  return resolveNakayamaEffectiveLoop({
    venue: "中山",
    surface: head.surface,
    distance: head.distance,
    courseLoop: head.loop,
  })
}

function turfStartKyoto(d: number, surface: string) {
  return surface === "ダート" && d === 1400
}

function turfStartNakayama(d: number, surface: string) {
  return surface === "ダート" && d === 1200
}

export const VENUE_DISTANCE_SEGMENTS: VenueDistanceSegment[] = [
  { id: "KYO_S1200I", venue: "京都", label: "京都・芝1200m（内回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 1200 && kyotoLoop(h, hs) === "内" },
  { id: "KYO_S1400I", venue: "京都", label: "京都・芝1400m（内回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 1400 && kyotoLoop(h, hs) === "内" },
  { id: "KYO_S1400O", venue: "京都", label: "京都・芝1400m（外回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 1400 && kyotoLoop(h, hs) === "外" },
  { id: "KYO_S1600I", venue: "京都", label: "京都・芝1600m（内回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 1600 && kyotoLoop(h, hs) === "内" },
  { id: "KYO_S1600O", venue: "京都", label: "京都・芝1600m（外回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 1600 && kyotoLoop(h, hs) === "外" },
  { id: "KYO_S1800O", venue: "京都", label: "京都・芝1800m（外回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 1800 && kyotoLoop(h, hs) === "外" },
  { id: "KYO_S2000I", venue: "京都", label: "京都・芝2000m（内回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 2000 && kyotoLoop(h, hs) === "内" },
  { id: "KYO_S2200O", venue: "京都", label: "京都・芝2200m（外回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 2200 && kyotoLoop(h, hs) === "外" },
  { id: "KYO_S2400O", venue: "京都", label: "京都・芝2400m（外回り）", match: (h, hs) => h.venue === "京都" && h.surface === "芝" && h.distance === 2400 && kyotoLoop(h, hs) === "外" },
  {
    id: "KYO_S3000O",
    venue: "京都",
    label: "京都・芝3000m／3200m（外回り）",
    match: (h, hs) => h.venue === "京都" && h.surface === "芝" && (h.distance === 3000 || h.distance === 3200) && kyotoLoop(h, hs) === "外",
  },
  { id: "KYO_D1200", venue: "京都", label: "京都・ダート1200m", match: (h) => h.venue === "京都" && h.surface === "ダート" && h.distance === 1200 },
  { id: "KYO_D1400TS", venue: "京都", label: "京都・ダート1400m（芝スタート）", match: (h) => h.venue === "京都" && h.surface === "ダート" && h.distance === 1400 && turfStartKyoto(h.distance, h.surface) },
  { id: "KYO_D1800", venue: "京都", label: "京都・ダート1800m", match: (h) => h.venue === "京都" && h.surface === "ダート" && h.distance === 1800 },
  { id: "KYO_D1900", venue: "京都", label: "京都・ダート1900m", match: (h) => h.venue === "京都" && h.surface === "ダート" && h.distance === 1900 },
  { id: "NY_S1200O", venue: "中山", label: "中山・芝1200m（外回り）", match: (h, hs) => h.venue === "中山" && h.surface === "芝" && h.distance === 1200 && nakayamaLoop(h, hs) === "外" },
  { id: "NY_S1600O", venue: "中山", label: "中山・芝1600m（外回り）", match: (h, hs) => h.venue === "中山" && h.surface === "芝" && h.distance === 1600 && nakayamaLoop(h, hs) === "外" },
  { id: "NY_S1800I", venue: "中山", label: "中山・芝1800m（内回り）", match: (h, hs) => h.venue === "中山" && h.surface === "芝" && h.distance === 1800 && nakayamaLoop(h, hs) === "内" },
  { id: "NY_S2000I", venue: "中山", label: "中山・芝2000m（内回り）", match: (h, hs) => h.venue === "中山" && h.surface === "芝" && h.distance === 2000 && nakayamaLoop(h, hs) === "内" },
  { id: "NY_S2200O", venue: "中山", label: "中山・芝2200m（外回り）", match: (h, hs) => h.venue === "中山" && h.surface === "芝" && h.distance === 2200 && nakayamaLoop(h, hs) === "外" },
  { id: "NY_S2500I", venue: "中山", label: "中山・芝2500m（内回り）", match: (h, hs) => h.venue === "中山" && h.surface === "芝" && h.distance === 2500 && nakayamaLoop(h, hs) === "内" },
  { id: "NY_S3600", venue: "中山", label: "中山・芝3600m（長距離）", match: (h) => h.venue === "中山" && h.surface === "芝" && h.distance === 3600 },
  { id: "NY_D1200TS", venue: "中山", label: "中山・ダート1200m（芝スタート）", match: (h) => h.venue === "中山" && h.surface === "ダート" && h.distance === 1200 && turfStartNakayama(h.distance, h.surface) },
  { id: "NY_D1800", venue: "中山", label: "中山・ダート1800m", match: (h) => h.venue === "中山" && h.surface === "ダート" && h.distance === 1800 },
  { id: "NY_D2400", venue: "中山", label: "中山・ダート2400m／2500m", match: (h) => h.venue === "中山" && h.surface === "ダート" && (h.distance === 2400 || h.distance === 2500) },
  { id: "KOK_S1200", venue: "小倉", label: "小倉・芝1200m", match: (h) => h.venue === "小倉" && h.surface === "芝" && h.distance === 1200 },
  { id: "KOK_S1700", venue: "小倉", label: "小倉・芝1700m", match: (h) => h.venue === "小倉" && h.surface === "芝" && h.distance === 1700 },
  { id: "KOK_S1800", venue: "小倉", label: "小倉・芝1800m", match: (h) => h.venue === "小倉" && h.surface === "芝" && h.distance === 1800 },
  { id: "KOK_S2000", venue: "小倉", label: "小倉・芝2000m", match: (h) => h.venue === "小倉" && h.surface === "芝" && h.distance === 2000 },
  { id: "KOK_S2600", venue: "小倉", label: "小倉・芝2600m", match: (h) => h.venue === "小倉" && h.surface === "芝" && h.distance === 2600 },
  { id: "KOK_D1000", venue: "小倉", label: "小倉・ダート1000m", match: (h) => h.venue === "小倉" && h.surface === "ダート" && h.distance === 1000 },
  { id: "KOK_D1700", venue: "小倉", label: "小倉・ダート1700m", match: (h) => h.venue === "小倉" && h.surface === "ダート" && h.distance === 1700 },
  { id: "KOK_D2400", venue: "小倉", label: "小倉・ダート2400m", match: (h) => h.venue === "小倉" && h.surface === "ダート" && h.distance === 2400 },
]

function hanshinLoop(head: RaceEntry, horses: RaceEntry[]) {
  const fromHead = resolveHanshinEffectiveLoop({
    venue: "阪神",
    surface: head.surface,
    distance: head.distance,
    courseLoop: head.loop,
  })
  if (fromHead) return fromHead
  if (head.surface !== "芝") return null
  const d = head.distance
  if (d === 1200 || d === 1400 || d === 2000 || d === 2200) return "内"
  if (d === 1600 || d === 1800 || d === 2400 || d === 2600 || d === 3000 || d === 3200) return "外"
  return null
}

function turfStartHanshin(d: number, surface: string) {
  return surface === "ダート" && (d === 1400 || d === 2000)
}

function turfStartChukyo(d: number, surface: string) {
  return surface === "ダート" && d === 1400
}

/** 阪神13＋中京10（既存32に追加） */
export const VENUE_DISTANCE_SEGMENTS_HS_CK: VenueDistanceSegment[] = [
  {
    id: "HSN_S1200I",
    venue: "阪神",
    label: "阪神・芝1200m（内回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 1200 && hanshinLoop(h, hs) === "内",
  },
  {
    id: "HSN_S1400I",
    venue: "阪神",
    label: "阪神・芝1400m（内回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 1400 && hanshinLoop(h, hs) === "内",
  },
  {
    id: "HSN_S1600O",
    venue: "阪神",
    label: "阪神・芝1600m（外回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 1600 && hanshinLoop(h, hs) === "外",
  },
  {
    id: "HSN_S1800O",
    venue: "阪神",
    label: "阪神・芝1800m（外回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 1800 && hanshinLoop(h, hs) === "外",
  },
  {
    id: "HSN_S2000I",
    venue: "阪神",
    label: "阪神・芝2000m（内回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 2000 && hanshinLoop(h, hs) === "内",
  },
  {
    id: "HSN_S2200I",
    venue: "阪神",
    label: "阪神・芝2200m（内回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 2200 && hanshinLoop(h, hs) === "内",
  },
  {
    id: "HSN_S2400O",
    venue: "阪神",
    label: "阪神・芝2400m（外回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 2400 && hanshinLoop(h, hs) === "外",
  },
  {
    id: "HSN_S2600O",
    venue: "阪神",
    label: "阪神・芝2600m（外回り）",
    match: (h, hs) => h.venue === "阪神" && h.surface === "芝" && h.distance === 2600 && hanshinLoop(h, hs) === "外",
  },
  {
    id: "HSN_S3000O",
    venue: "阪神",
    label: "阪神・芝3000m／3200m（外回り）",
    match: (h, hs) =>
      h.venue === "阪神" && h.surface === "芝" && (h.distance === 3000 || h.distance === 3200) && hanshinLoop(h, hs) === "外",
  },
  { id: "HSN_D1200", venue: "阪神", label: "阪神・ダート1200m", match: (h) => h.venue === "阪神" && h.surface === "ダート" && h.distance === 1200 },
  {
    id: "HSN_D1400TS",
    venue: "阪神",
    label: "阪神・ダート1400m（芝スタート）",
    match: (h) => h.venue === "阪神" && h.surface === "ダート" && h.distance === 1400 && turfStartHanshin(h.distance, h.surface),
  },
  { id: "HSN_D1800", venue: "阪神", label: "阪神・ダート1800m", match: (h) => h.venue === "阪神" && h.surface === "ダート" && h.distance === 1800 },
  {
    id: "HSN_D2000TS",
    venue: "阪神",
    label: "阪神・ダート2000m（芝スタート）",
    match: (h) => h.venue === "阪神" && h.surface === "ダート" && h.distance === 2000 && turfStartHanshin(h.distance, h.surface),
  },
  { id: "CKY_S1200", venue: "中京", label: "中京・芝1200m", match: (h) => h.venue === "中京" && h.surface === "芝" && h.distance === 1200 },
  { id: "CKY_S1400", venue: "中京", label: "中京・芝1400m", match: (h) => h.venue === "中京" && h.surface === "芝" && h.distance === 1400 },
  { id: "CKY_S1600", venue: "中京", label: "中京・芝1600m", match: (h) => h.venue === "中京" && h.surface === "芝" && h.distance === 1600 },
  { id: "CKY_S2000", venue: "中京", label: "中京・芝2000m", match: (h) => h.venue === "中京" && h.surface === "芝" && h.distance === 2000 },
  { id: "CKY_S2200", venue: "中京", label: "中京・芝2200m", match: (h) => h.venue === "中京" && h.surface === "芝" && h.distance === 2200 },
  { id: "CKY_S3000", venue: "中京", label: "中京・芝3000m", match: (h) => h.venue === "中京" && h.surface === "芝" && h.distance === 3000 },
  { id: "CKY_D1200", venue: "中京", label: "中京・ダート1200m", match: (h) => h.venue === "中京" && h.surface === "ダート" && h.distance === 1200 },
  {
    id: "CKY_D1400TS",
    venue: "中京",
    label: "中京・ダート1400m（芝スタート）",
    match: (h) => h.venue === "中京" && h.surface === "ダート" && h.distance === 1400 && turfStartChukyo(h.distance, h.surface),
  },
  { id: "CKY_D1800", venue: "中京", label: "中京・ダート1800m", match: (h) => h.venue === "中京" && h.surface === "ダート" && h.distance === 1800 },
  { id: "CKY_D1900", venue: "中京", label: "中京・ダート1900m", match: (h) => h.venue === "中京" && h.surface === "ダート" && h.distance === 1900 },
]

export const ALL5_VENUE_DISTANCE_SEGMENTS: VenueDistanceSegment[] = [
  ...VENUE_DISTANCE_SEGMENTS,
  ...VENUE_DISTANCE_SEGMENTS_HS_CK,
]