export const VENUES = [
  "札幌",
  "函館",
  "福島",
  "新潟",
  "東京",
  "中山",
  "中京",
  "京都",
  "阪神",
  "小倉",
] as const

export const SURFACES = ["芝", "ダート", "障害"] as const
export const DIRECTIONS = ["右", "左", "直線"] as const
export const COURSE_LOOPS = ["内", "外"] as const
export const COURSE_CODES = ["A", "B", "C", "D"] as const
export const TRACK_CONDITIONS = ["良", "稍重", "重", "不良"] as const
export const LAP_TYPES = [
  "ハイペース",
  "ミドルペース",
  "スローペース",
  "前傾ラップ",
  "後傾ラップ",
] as const
export const PCI_BANDS = [
  "45.0未満(前傾/消耗)",
  "45.0〜49.9(やや前傾)",
  "50.0〜54.9(標準/やや後傾)",
  "55.0以上(瞬発力戦)",
] as const
export const DISTANCE_BANDS = ["短距離", "マイル", "中距離", "長距離"] as const
export const GATES = [1, 2, 3, 4, 5, 6, 7, 8] as const
export const MEETING_DAYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
export const FIELD_SIZES = [8, 10, 12, 14, 16, 18] as const
export const POPULARITIES = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
] as const

export const RACE_CLASSES = ["新馬", "未勝利", "1勝", "2勝", "3勝", "OP", "重賞"] as const
export const RUNNING_STYLES = ["逃げ", "先行", "差し", "追込"] as const
export const SIRE_LINES = [
  "サンデー系",
  "キングカメハメハ系",
  "ミスプロ系",
  "ノーザンダンサー系",
  "その他",
] as const
export const FARMS = ["ノーザンF", "社台F", "その他"] as const
export const SEXES = ["牡", "牝", "セン"] as const
export const AGE_LABELS = ["2歳", "3歳", "4歳", "5歳", "6歳", "7歳以上"] as const
export const WEIGHT_BANDS = [
  "〜439kg",
  "440-459kg",
  "460-479kg",
  "480-499kg",
  "500kg〜",
] as const
export const WEIGHT_DELTAS = [
  "-10kg以下",
  "-9〜-4kg",
  "±3kg",
  "+4〜+9kg",
  "+10kg以上",
] as const
export const PREV_FINISHES = ["1着", "2着", "3着", "4-5着", "6着以下", "初出走"] as const
export const PREV_MARGINS = [
  "前走1着(0.3秒以上圧勝)",
  "前走1着(0.2秒以下)",
  "前走惜敗(ハナ〜0.2秒差)",
  "前走善戦(0.3〜0.5秒差)",
  "前走0.6秒以上負け",
] as const
export const DISTANCE_CHANGES = ["距離延長", "同距離", "距離短縮"] as const
export const INTERVALS = ["連闘", "中1週", "中2週", "中3週", "休み明け"] as const
export const JOCKEY_CHANGES = ["あり", "なし"] as const
export const RIDE_STREAKS = ["テン乗り", "継続2戦目", "3〜4戦目", "5戦目以上"] as const
export const SPEED_BANDS = ["70以上", "60〜69", "50〜59", "40〜49", "40未満"] as const
export const CENTERS = ["美浦", "栗東"] as const
export const OWNER_TYPES = ["個人", "クラブ", "法人"] as const

export const DISTANCE_PRESETS = [
  1000, 1150, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2100, 2200,
  2400, 2500, 2600, 3000, 3110, 3170, 3200, 3390, 3600,
] as const

export const SIRES = [
  "ディープインパクト",
  "キングカメハメハ",
  "ロードカナロア",
  "キズナ",
  "エピファネイア",
  "ドゥラメンテ",
  "ハーツクライ",
  "モーリス",
  "ハービンジャー",
  "スクリーンヒーロー",
] as const

export const BROODMARE_SIRES = [
  "サンデーサイレンス",
  "キングカメハメハ",
  "ディープインパクト",
  "フレンチデピュティ",
  "アグネスタキオン",
  "クロフネ",
  "ダンスインザダーク",
  "ステイゴールド",
  "キングマンボ",
  "ブライアンズタイム",
] as const

export const JOCKEYS = [
  "川田将雅",
  "C.ルメール",
  "戸崎圭太",
  "横山武史",
  "松山弘平",
  "岩田望来",
  "丹内祐次",
  "藤岡佑介",
  "幸英明",
  "西村淳也",
] as const

export const TRAINERS = [
  "友道康夫",
  "堀宣行",
  "矢作芳人",
  "木村哲也",
  "斉藤崇史",
  "国枝栄",
  "池江泰寿",
  "鹿戸雄一",
] as const

export type Venue = (typeof VENUES)[number]
export type Surface = (typeof SURFACES)[number]
export type Direction = (typeof DIRECTIONS)[number]
export type CourseLoop = (typeof COURSE_LOOPS)[number]
export type CourseCode = (typeof COURSE_CODES)[number]
export type TrackCondition = (typeof TRACK_CONDITIONS)[number]
export type LapType = (typeof LAP_TYPES)[number]
export type PciBand = (typeof PCI_BANDS)[number]
export type DistanceBand = (typeof DISTANCE_BANDS)[number]
export type RaceClass = (typeof RACE_CLASSES)[number]
export type RunningStyle = (typeof RUNNING_STYLES)[number]
export type SireLine = (typeof SIRE_LINES)[number]
export type Farm = (typeof FARMS)[number]
export type Sex = (typeof SEXES)[number]

/** JRA-VAN の性別は牡・牝・セ。画面と集計はセンに揃える。 */
export function canonicalSex(value: string): Sex {
  const text = value.normalize("NFKC").trim()
  if (text.startsWith("牡")) return "牡"
  if (text.startsWith("牝")) return "牝"
  if (text.startsWith("セ") || text.startsWith("せん") || text.startsWith("騸")) return "セン"
  return text as Sex
}

/** JRA-VAN の馬場状態は良・稍重・重・不良。 */
export function canonicalGoing(value: string): TrackCondition {
  const text = value.normalize("NFKC").trim()
  if (text.startsWith("稍")) return "稍重"
  if (text.startsWith("不")) return "不良"
  if (text.startsWith("良")) return "良"
  if (text.startsWith("重")) return "重"
  return text as TrackCondition
}
export type AgeLabel = (typeof AGE_LABELS)[number]
export type WeightBand = (typeof WEIGHT_BANDS)[number]
export type WeightDelta = (typeof WEIGHT_DELTAS)[number]
export type PrevFinish = (typeof PREV_FINISHES)[number]
export type PrevMargin = (typeof PREV_MARGINS)[number]
export type DistanceChange = (typeof DISTANCE_CHANGES)[number]
export type Interval = (typeof INTERVALS)[number]
export type JockeyChange = (typeof JOCKEY_CHANGES)[number]
export type RideStreak = (typeof RIDE_STREAKS)[number]
export type SpeedBand = (typeof SPEED_BANDS)[number]
export type Center = (typeof CENTERS)[number]
export type OwnerType = (typeof OWNER_TYPES)[number]
export type Trainer = (typeof TRAINERS)[number]
export type Sire = (typeof SIRES)[number]
export type BroodmareSire = (typeof BROODMARE_SIRES)[number]
export type FilterTab = "course" | "pace" | "blood" | "horse" | "people" | "odds"

export const SIRE_LINE_OF = {
  ディープインパクト: "サンデー系",
  キングカメハメハ: "キングカメハメハ系",
  ロードカナロア: "キングカメハメハ系",
  キズナ: "サンデー系",
  エピファネイア: "サンデー系",
  ドゥラメンテ: "キングカメハメハ系",
  ハーツクライ: "サンデー系",
  モーリス: "ミスプロ系",
  ハービンジャー: "ノーザンダンサー系",
  スクリーンヒーロー: "その他",
} as const satisfies Record<Sire, SireLine>

export const BROODMARE_LINE_OF = {
  サンデーサイレンス: "サンデー系",
  キングカメハメハ: "キングカメハメハ系",
  ディープインパクト: "サンデー系",
  フレンチデピュティ: "ノーザンダンサー系",
  アグネスタキオン: "サンデー系",
  クロフネ: "ノーザンダンサー系",
  ダンスインザダーク: "サンデー系",
  ステイゴールド: "サンデー系",
  キングマンボ: "ミスプロ系",
  ブライアンズタイム: "その他",
} as const satisfies Record<BroodmareSire, SireLine>

export const TRAINER_CENTER = {
  友道康夫: "栗東",
  堀宣行: "美浦",
  矢作芳人: "栗東",
  木村哲也: "美浦",
  斉藤崇史: "栗東",
  国枝栄: "美浦",
  池江泰寿: "栗東",
  鹿戸雄一: "美浦",
} as const satisfies Record<Trainer, Center>

export type RaceEntry = {
  id: string
  date: string
  raceName: string
  horse: string
  venue: Venue
  surface: Surface
  distance: number
  direction: Direction
  loop: CourseLoop | null
  courseCode: CourseCode
  meetingDay: number
  raceClass: RaceClass
  fieldSize: number
  sire: Sire
  sireLine: SireLine
  broodmareSire: BroodmareSire
  broodmareSireLine: SireLine
  farm: Farm
  sex: Sex
  age: number
  bodyWeight: number
  weightDiff: number
  prevFinish: number | null
  /** このレースの走破タイム（秒） */
  finishTimeSec: number | null
  /** 同競馬場・同種別・同距離の持ちタイム（秒）。このレースより前の最速 */
  bestCourseTimeSec: number | null
  bestCourseGoing: TrackCondition | null
  /** 前走で1着馬につけた、または前走で勝ったときの着差（秒、絶対値） */
  prevMarginSec: number | null
  prevMarginLabel: string | null
  distanceChange: DistanceChange
  interval: Interval
  /** 基準タイムとの差を距離換算した独自のスピード指数 */
  speedIndex: number | null
  jockey: string
  jockeyChange: JockeyChange
  /** テン乗り、継続2戦目、3〜4戦目、5戦目以上 */
  rideStreak: RideStreak
  trainer: Trainer
  center: Center
  owner: OwnerType
  gate: number
  /** 斤量（kg）。成績スライスに列があるときだけ入る。 */
  impost?: number | null
  runningStyle: RunningStyle
  popularity: number
  trackCondition: TrackCondition
  cushion: number | null
  first3f: number
  last3f: number
  lapType: LapType
  /** 各馬PCI。TARGET frontier JV の計算式 */
  pci: number | null
  /** そのレースの1〜3着馬PCIの平均 */
  pci3: number | null
  /** レース全体の走破タイムと上がり3Fから出したPCI */
  rpci: number | null
  finish: number
  /** 単勝オッズ（小数）。1着のとき 100円に対する払戻倍率 */
  winOdds: number
  /** 複勝オッズ（小数）。3着以内の払戻倍率。着外は 0 */
  placeOdds: number
  /** 単勝の確定払戻（円）。100円あたり。1着以外は 0 */
  winPayout: number
  /** 複勝の確定払戻（円）。100円あたり。3着以外は 0 */
  placePayout: number
}

export type ChipFilters = {
  venues: Venue[]
  surfaces: Surface[]
  distances: number[]
  bands: DistanceBand[]
  directions: Direction[]
  loops: CourseLoop[]
  courseCodes: CourseCode[]
  conditions: TrackCondition[]
  meetingDays: number[]
  classes: RaceClass[]
  stakesNames: string[]
  fieldSizes: number[]
  lapTypes: LapType[]
  pciBands: PciBand[]
  rpciBands: PciBand[]
  runningStyles: RunningStyle[]
  gates: number[]
  sires: string[]
  broodmareSires: BroodmareSire[]
  sireLines: SireLine[]
  broodmareSireLines: SireLine[]
  farms: Farm[]
  sexes: Sex[]
  ages: AgeLabel[]
  weightBands: WeightBand[]
  weightDeltas: WeightDelta[]
  prevFinishes: PrevFinish[]
  prevMargins: PrevMargin[]
  distanceChanges: DistanceChange[]
  intervals: Interval[]
  speedBands: SpeedBand[]
  jockeys: string[]
  jockeyChanges: JockeyChange[]
  rideStreaks: RideStreak[]
  trainers: Trainer[]
  centers: Center[]
  owners: OwnerType[]
  popularities: number[]
}

/** standard は平場5年・重賞10年。all は全クラス5年。3 と 1 は全クラス同じ年数。 */
export type DataWindow = "standard" | "3" | "1" | "all"

export const DATA_WINDOWS = ["standard", "3", "1", "all"] as const satisfies readonly DataWindow[]

export type Filters = ChipFilters & {
  window: DataWindow
  cushionMin: string
  cushionMax: string
  first3fMin: string
  first3fMax: string
  last3fMin: string
  last3fMax: string
  oddsMin: string
  oddsMax: string
  exclude: ChipFilters
}

export type PickMode = "include" | "exclude"

export function emptyChips(): ChipFilters {
  return {
    venues: [],
    surfaces: [],
    distances: [],
    bands: [],
    directions: [],
    loops: [],
    courseCodes: [],
    conditions: [],
    meetingDays: [],
    classes: [],
    stakesNames: [],
    fieldSizes: [],
    lapTypes: [],
    pciBands: [],
    rpciBands: [],
    runningStyles: [],
    gates: [],
    sires: [],
    broodmareSires: [],
    sireLines: [],
    broodmareSireLines: [],
    farms: [],
    sexes: [],
    ages: [],
    weightBands: [],
    weightDeltas: [],
    prevFinishes: [],
    prevMargins: [],
    distanceChanges: [],
    intervals: [],
    speedBands: [],
    jockeys: [],
    jockeyChanges: [],
    rideStreaks: [],
    trainers: [],
    centers: [],
    owners: [],
    popularities: [],
  }
}

export function emptyFilters(): Filters {
  return {
    ...emptyChips(),
    window: "standard",
    cushionMin: "",
    cushionMax: "",
    first3fMin: "",
    first3fMax: "",
    last3fMin: "",
    last3fMax: "",
    oddsMin: "",
    oddsMax: "",
    exclude: emptyChips(),
  }
}

export const EMPTY_FILTERS: Filters = emptyFilters()

export function toggleChip<K extends keyof ChipFilters>(
  filters: Filters,
  key: K,
  value: ChipFilters[K][number],
  mode: PickMode
): Filters {
  const include = filters[key] as ChipFilters[K][number][]
  const excluded = filters.exclude[key] as ChipFilters[K][number][]
  const without = (list: ChipFilters[K][number][]) => list.filter((item) => item !== value)
  let nextInclude = include
  let nextExclude = excluded
  if (mode === "include") {
    nextInclude = include.includes(value) ? without(include) : [...include, value]
    nextExclude = without(excluded)
  } else {
    nextExclude = excluded.includes(value) ? without(excluded) : [...excluded, value]
    nextInclude = without(include)
  }
  if (key === "distances") {
    const sortDistance = (list: ChipFilters[K][number][]) =>
      [...list].sort((a, b) => Number(a) - Number(b))
    nextInclude = sortDistance(nextInclude)
    nextExclude = sortDistance(nextExclude)
  }
  return {
    ...filters,
    [key]: nextInclude,
    exclude: { ...filters.exclude, [key]: nextExclude },
  }
}

export function distanceBand(distance: number): DistanceBand {
  if (distance <= 1400) return "短距離"
  if (distance <= 1800) return "マイル"
  if (distance <= 2400) return "中距離"
  return "長距離"
}

export const BAND_HINT: Record<DistanceBand, string> = {
  短距離: "〜1400m",
  マイル: "1401–1800m",
  中距離: "1801–2400m",
  長距離: "2401m〜",
}

export function ageLabel(age: number): AgeLabel {
  if (age >= 7) return "7歳以上"
  if (age === 2) return "2歳"
  if (age === 3) return "3歳"
  if (age === 4) return "4歳"
  if (age === 5) return "5歳"
  return "6歳"
}

export function weightBand(kg: number): WeightBand {
  if (kg < 440) return "〜439kg"
  if (kg < 460) return "440-459kg"
  if (kg < 480) return "460-479kg"
  if (kg < 500) return "480-499kg"
  return "500kg〜"
}

export function speedBand(index: number | null): SpeedBand | null {
  if (index === null || !Number.isFinite(index)) return null
  if (index >= 70) return "70以上"
  if (index >= 60) return "60〜69"
  if (index >= 50) return "50〜59"
  if (index >= 40) return "40〜49"
  return "40未満"
}

export function weightDeltaBand(diff: number): WeightDelta {
  if (diff <= -10) return "-10kg以下"
  if (diff <= -4) return "-9〜-4kg"
  if (diff <= 3) return "±3kg"
  if (diff <= 9) return "+4〜+9kg"
  return "+10kg以上"
}

export function prevFinishLabel(finish: number | null): PrevFinish {
  if (finish === null) return "初出走"
  if (finish === 1) return "1着"
  if (finish === 2) return "2着"
  if (finish === 3) return "3着"
  if (finish <= 5) return "4-5着"
  return "6着以下"
}

function filled(value: string) {
  return value.trim() !== ""
}

function chipTabCount(filters: ChipFilters, tab: FilterTab) {
  switch (tab) {
    case "course":
      return (
        filters.venues.length +
        filters.surfaces.length +
        filters.distances.length +
        filters.bands.length +
        filters.directions.length +
        filters.loops.length +
        filters.courseCodes.length +
        filters.conditions.length +
        filters.meetingDays.length +
        filters.classes.length +
        filters.stakesNames.length +
        filters.fieldSizes.length
      )
    case "pace":
      return (
        filters.lapTypes.length +
        filters.pciBands.length +
        filters.rpciBands.length +
        filters.runningStyles.length +
        filters.gates.length +
        filters.speedBands.length
      )
    case "blood":
      return (
        filters.sires.length +
        filters.broodmareSires.length +
        filters.sireLines.length +
        filters.broodmareSireLines.length +
        filters.farms.length
      )
    case "horse":
      return (
        filters.sexes.length +
        filters.ages.length +
        filters.weightBands.length +
        filters.weightDeltas.length +
        filters.prevFinishes.length +
        filters.prevMargins.length +
        filters.distanceChanges.length +
        filters.intervals.length
      )
    case "people":
      return (
        filters.jockeys.length +
        filters.jockeyChanges.length +
        filters.rideStreaks.length +
        filters.trainers.length +
        filters.centers.length +
        filters.owners.length
      )
    case "odds":
      return filters.popularities.length
  }
}

export function filterTabCount(filters: Filters, tab: FilterTab) {
  const ranges =
    tab === "course"
      ? (filled(filters.cushionMin) ? 1 : 0) + (filled(filters.cushionMax) ? 1 : 0)
      : tab === "pace"
        ? (filled(filters.first3fMin) ? 1 : 0) +
          (filled(filters.first3fMax) ? 1 : 0) +
          (filled(filters.last3fMin) ? 1 : 0) +
          (filled(filters.last3fMax) ? 1 : 0)
        : tab === "odds"
          ? (filled(filters.oddsMin) ? 1 : 0) + (filled(filters.oddsMax) ? 1 : 0)
          : 0
  return chipTabCount(filters, tab) + chipTabCount(filters.exclude, tab) + ranges
}

export function totalFilterCount(filters: Filters) {
  return (
    (filters.window === "standard" ? 0 : 1) +
    filterTabCount(filters, "course") +
    filterTabCount(filters, "pace") +
    filterTabCount(filters, "blood") +
    filterTabCount(filters, "horse") +
    filterTabCount(filters, "people") +
    filterTabCount(filters, "odds")
  )
}
