import { VENUES } from "@/lib/types"

/** JRA-VAN の競馬場コード。01〜10 が中央の10場。 */
const JRA_VENUE_CODES = new Set(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"])

const LOCAL_TRACKS = [
  "浦和",
  "大井",
  "川崎",
  "船橋",
  "盛岡",
  "門別",
  "名古屋",
  "園田",
  "佐賀",
  "高知",
  "金沢",
  "笠松",
  "水沢",
  "帯広",
  "姫路",
]

/** 中央競馬の10場（札幌〜小倉、または競馬場コード 01〜10）なら true。 */
export function isJraVenue(venue: string) {
  const text = venue.normalize("NFKC").trim()
  if ((VENUES as readonly string[]).includes(text)) return true
  return JRA_VENUE_CODES.has(text)
}

/** レース名にグレード表記が無くても重賞として扱う名前と、そのグレード。 */
const GRADED_RACES = [
  ["東京スポーツ杯", "GⅢ"],
  ["京都2歳ステークス", "GⅢ"],
  ["東京新聞杯", "GⅢ"],
  ["フェブラリーステークス", "GⅠ"],
  ["高松宮記念", "GⅠ"],
  ["大阪杯", "GⅠ"],
  ["桜花賞", "GⅠ"],
  ["皐月賞", "GⅠ"],
  ["天皇賞", "GⅠ"],
  ["NHKマイルカップ", "GⅠ"],
  ["ヴィクトリアマイル", "GⅠ"],
  ["オークス", "GⅠ"],
  ["日本ダービー", "GⅠ"],
  ["東京優駿", "GⅠ"],
  ["安田記念", "GⅠ"],
  ["宝塚記念", "GⅠ"],
  ["スプリンターズステークス", "GⅠ"],
  ["秋華賞", "GⅠ"],
  ["菊花賞", "GⅠ"],
  ["エリザベス女王杯", "GⅠ"],
  ["マイルチャンピオンシップ", "GⅠ"],
  ["ジャパンカップ", "GⅠ"],
  ["チャンピオンズカップ", "GⅠ"],
  ["阪神ジュベナイルフィリーズ", "GⅠ"],
  ["朝日杯フューチュリティステークス", "GⅠ"],
  ["ホープフルステークス", "GⅠ"],
  ["有馬記念", "GⅠ"],
  ["日経新春杯", "GⅡ"],
  ["京都金杯", "GⅢ"],
  ["中山金杯", "GⅢ"],
  ["共同通信杯", "GⅢ"],
  ["フェアリーステークス", "GⅢ"],
  ["クイーンカップ", "GⅢ"],
  ["弥生賞", "GⅡ"],
  ["フィリーズレビュー", "GⅡ"],
  ["フラワーカップ", "GⅢ"],
  ["ファルコンステークス", "GⅢ"],
  ["毎日杯", "GⅢ"],
  ["ニュージーランドトロフィー", "GⅡ"],
  ["アーリントンカップ", "GⅢ"],
  ["青葉賞", "GⅡ"],
  ["京都新聞杯", "GⅡ"],
  ["葵ステークス", "GⅢ"],
  ["函館スプリントステークス", "GⅢ"],
  ["府中牝馬ステークス", "GⅡ"],
  ["毎日王冠", "GⅡ"],
  ["富士ステークス", "GⅡ"],
  ["アルゼンチン共和国杯", "GⅡ"],
  ["京王杯2歳ステークス", "GⅡ"],
  ["ファンタジーステークス", "GⅢ"],
  ["京阪杯", "GⅢ"],
  ["チャレンジカップ", "GⅢ"],
  ["ターコイズステークス", "GⅢ"],
  ["中日新聞杯", "GⅢ"],
  ["阪神カップ", "GⅡ"],
  ["ラジオNIKKEI杯", "GⅢ"],
  ["ステイヤーズステークス", "GⅡ"],
  ["カペラステークス", "GⅢ"],
  ["鳴尾記念", "GⅢ"],
  ["小倉記念", "GⅢ"],
  ["小倉大賞典", "GⅢ"],
] as const

export const GRADED_RACE_NAMES = GRADED_RACES.map((item) => item[0])

/** 画面の重賞名と、成績テーブルに入っている正式名。先頭が名簿側の名前。 */
const STAKES_ALIASES = [
  ["日本ダービー", "東京優駿"],
  ["オークス", "優駿牝馬"],
  ["天皇賞", "天皇賞（春）", "天皇賞（秋）"],
  ["チャンピオンズカップ", "ジャパンカップダート"],
] as const

/** 成績検索用。選んだ重賞名と、同じレースの正式名、半角・全角の違いを返す。 */
export function stakesLookupNames(name: string) {
  const compact = compactRaceName(name)
  const seeds = new Set<string>([name])
  for (const group of STAKES_ALIASES) {
    if (compact === compactRaceName(group[0])) {
      for (const item of group) seeds.add(item)
    }
  }
  const names = new Set<string>()
  for (const seed of seeds) {
    // NFKC は（）を半角にする。成績のレース名は全角括弧なので、検索語は全角に戻す。
    const normalized = seed.normalize("NFKC").trim().replaceAll("(", "（").replaceAll(")", "）")
    if (!normalized) continue
    names.add(normalized)
    names.add(normalized.replace(/[A-Za-z0-9]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0xfee0)))
  }
  return [...names]
}

export function compactRaceName(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, "")
}

const COURSE_STUB = /^(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)(?:芝|ダート?)\d{3,4}$/

/** コース名と距離だけの仮名や条件文は重賞名簿に出さない。 */
export function stakesRosterName(raceName: string) {
  const compact = compactRaceName(raceName)
  if (!compact || COURSE_STUB.test(compact) || compact.startsWith("サラ系")) return ""
  if (LOCAL_TRACKS.some((track) => compact.includes(track))) return ""
  for (const item of GRADED_RACE_NAMES) {
    const needle = compactRaceName(item)
    if (compact === needle || (needle.length >= 5 && compact.endsWith(needle))) return item
  }
  if (/(?:J\.?)?G[1-3](?!\d)/i.test(compact) || /Jpn[1-3]/i.test(compact)) {
    return compact.replace(/[（(].*$/, "")
  }
  if (/(記念|賞|カップ|ステークス|ダービー|トロフィー)/.test(compact)) {
    return compact.replace(/[（(].*$/, "")
  }
  return ""
}

export function raceNameHits(raceName: string, selected: readonly string[]) {
  const compact = compactRaceName(raceName)
  const needles = new Set<string>()
  for (const name of selected) {
    for (const item of stakesLookupNames(name)) needles.add(compactRaceName(item))
  }
  return [...needles].some((name) => name.length > 0 && (compact === name || (name.length >= 5 && compact.endsWith(name))))
}

/** 表示用。レース名に G1 等があればそれを優先し、無ければ重賞リストのグレード。 */
export function raceGradeLabel(raceName: string) {
  const name = compactRaceName(raceName)
  if (/GⅢ|GIII|G3(?!\d)|Jpn\s*3/i.test(name)) return "(GⅢ)"
  if (/GⅡ|GII(?!I)|G2(?!\d)|Jpn\s*2/i.test(name)) return "(GⅡ)"
  if (/GⅠ|GI(?!I)|G1(?!\d)|Jpn\s*1/i.test(name)) return "(GⅠ)"
  for (const [item, grade] of GRADED_RACES) {
    const needle = compactRaceName(item)
    if (name === needle || (needle.length >= 5 && name.endsWith(needle))) return `(${grade})`
  }
  return ""
}

/** G1・G2・G3、または重賞として登録したレース名かを判定する。 */
export function isGradedRace(raceName: string) {
  return raceGradeLabel(raceName) !== ""
}
