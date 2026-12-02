/** レース名にグレード表記が無くても重賞として扱う名前。 */
export const GRADED_RACE_NAMES = [
  "東京スポーツ杯",
  "京都2歳ステークス",
  "東京新聞杯",
  "フェブラリーステークス",
  "高松宮記念",
  "大阪杯",
  "桜花賞",
  "皐月賞",
  "天皇賞",
  "NHKマイルカップ",
  "ヴィクトリアマイル",
  "オークス",
  "日本ダービー",
  "東京優駿",
  "安田記念",
  "宝塚記念",
  "スプリンターズステークス",
  "秋華賞",
  "菊花賞",
  "エリザベス女王杯",
  "マイルチャンピオンシップ",
  "ジャパンカップ",
  "チャンピオンズカップ",
  "阪神ジュベナイルフィリーズ",
  "朝日杯フューチュリティステークス",
  "ホープフルステークス",
  "有馬記念",
  "日経新春杯",
  "京都金杯",
  "中山金杯",
  "共同通信杯",
  "フェアリーステークス",
  "クイーンカップ",
  "弥生賞",
  "フィリーズレビュー",
  "フラワーカップ",
  "ファルコンステークス",
  "毎日杯",
  "ニュージーランドトロフィー",
  "アーリントンカップ",
  "青葉賞",
  "京都新聞杯",
  "葵ステークス",
  "函館スプリントステークス",
  "府中牝馬ステークス",
  "毎日王冠",
  "富士ステークス",
  "アルゼンチン共和国杯",
  "京王杯2歳ステークス",
  "ファンタジーステークス",
  "京阪杯",
  "チャレンジカップ",
  "ターコイズステークス",
  "中日新聞杯",
  "阪神カップ",
  "ラジオNIKKEI杯",
  "ステイヤーズステークス",
  "カペラステークス",
  "小倉記念",
  "小倉大賞典",
] as const

export function compactRaceName(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, "")
}

const COURSE_STUB = /^(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)(?:芝|ダート?)\d{3,4}$/

/** コース名と距離だけの仮名や条件文は重賞名簿に出さない。 */
export function stakesRosterName(raceName: string) {
  const compact = compactRaceName(raceName)
  if (!compact || COURSE_STUB.test(compact) || compact.startsWith("サラ系")) return ""
  for (const item of GRADED_RACE_NAMES) {
    if (compact.includes(compactRaceName(item))) return item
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
  return selected.some((name) => compact.includes(compactRaceName(name)))
}

/** G1・G2・G3、または重賞として登録したレース名なら掲示板を出す。 */
export function isGradedRace(raceName: string) {
  const name = compactRaceName(raceName)
  if (/(?:J\.?)?G[1-3](?!\d)/i.test(name)) return true
  return GRADED_RACE_NAMES.some((item) => name.includes(compactRaceName(item)))
}
