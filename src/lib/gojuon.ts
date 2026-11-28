export const GOJUON_TABS = [
  { id: "all", label: "すべて" },
  { id: "a", label: "あ" },
  { id: "ka", label: "か" },
  { id: "sa", label: "さ" },
  { id: "ta", label: "た" },
  { id: "na", label: "な" },
  { id: "ha", label: "は" },
  { id: "ma", label: "ま" },
  { id: "ya", label: "や" },
  { id: "ra", label: "ら" },
  { id: "wa", label: "わ" },
] as const

export type GojuonId = (typeof GOJUON_TABS)[number]["id"]
export type GojuonRow = Exclude<GojuonId, "all">

const ROW_OF: Record<string, GojuonRow> = {}

const GROUPS: [GojuonRow, string][] = [
  ["a", "あいうえおぁぃぅぇぉゔ"],
  ["ka", "かきくけこがぎぐげご"],
  ["sa", "さしすせそざじずぜぞ"],
  ["ta", "たちつてとだぢづでどっ"],
  ["na", "なにぬねの"],
  ["ha", "はひふへほばびぶべぼぱぴぷぺぽ"],
  ["ma", "まみむめも"],
  ["ya", "やゆよゃゅょ"],
  ["ra", "らりるれろ"],
  ["wa", "わをんゎ"],
]

for (const [row, chars] of GROUPS) {
  for (const ch of chars) {
    ROW_OF[ch] = row
    const code = ch.codePointAt(0)!
    if (code >= 0x3041 && code <= 0x3096) ROW_OF[String.fromCodePoint(code + 0x60)] = row
  }
}

/** 先頭漢字の一般的な姓読みと行がずれる名前。長い接頭辞を優先する。 */
const EXCEPTION_YOMI: [string, string][] = [
  ["五十嵐", "いがらし"],
  ["武士沢", "ぶしざわ"],
  ["長谷川", "はせがわ"],
  ["長谷", "はせ"],
  ["大江原", "おおえはら"],
  ["幸英", "みゆき"],
  ["角田", "つのだ"],
  ["菅原", "すがわら"],
  ["菅野", "すがの"],
  ["城戸", "きど"],
  ["小沢", "おざわ"],
  ["小澤", "おざわ"],
  ["小野", "おの"],
  ["小田", "おだ"],
  ["小川", "おがわ"],
  ["小倉", "おぐら"],
  ["武藤", "むとう"],
  ["太田", "おおた"],
  ["太宰", "だざい"],
  ["遠山", "とおやま"],
  ["遠藤", "えんどう"],
  ["新井", "あらい"],
  ["新田", "にった"],
  ["本田", "ほんだ"],
  ["本間", "ほんま"],
  ["木幡", "こわた"],
  ["国分", "こくぶん"],
  ["清水", "しみず"],
  ["工藤", "くどう"],
  ["安藤", "あんどう"],
  ["安部", "あべ"],
  ["安倍", "あべ"],
  ["安田", "やすだ"],
]

const EXCEPTIONS = EXCEPTION_YOMI.slice().sort((a, b) => b[0].length - a[0].length)

/** 姓の先頭漢字 → 読み。五十音の行は読みの1文字目で決める。 */
const KANJI_YOMI: Record<string, string> = {
  阿: "あ",
  青: "あお",
  赤: "あか",
  秋: "あき",
  浅: "あさ",
  芦: "あし",
  綾: "あや",
  粟: "あわ",
  有: "あり",
  飯: "いい",
  井: "い",
  石: "いし",
  池: "いけ",
  今: "いま",
  伊: "い",
  岩: "いわ",
  稲: "いな",
  市: "いち",
  泉: "いずみ",
  磯: "いそ",
  猪: "い",
  一: "いち",
  宇: "う",
  上: "うえ",
  内: "うち",
  梅: "うめ",
  浦: "うら",
  植: "うえ",
  江: "え",
  榎: "え",
  大: "おお",
  岡: "おか",
  奥: "おく",
  尾: "お",
  荻: "おぎ",
  生: "お",
  織: "おり",
  加: "か",
  嘉: "か",
  香: "か",
  河: "かわ",
  川: "かわ",
  柏: "かし",
  勝: "かつ",
  片: "かた",
  鎌: "かま",
  釜: "かま",
  亀: "かめ",
  梶: "かじ",
  笠: "かさ",
  金: "かな",
  神: "かみ",
  垣: "かき",
  柿: "かき",
  貝: "かい",
  賀: "が",
  木: "き",
  北: "きた",
  菊: "きく",
  岸: "きし",
  切: "きり",
  桐: "きり",
  久: "く",
  栗: "くり",
  黒: "くろ",
  熊: "くま",
  倉: "くら",
  国: "こく",
  小: "こ",
  児: "こ",
  越: "こし",
  後: "ご",
  五: "ご",
  佐: "さ",
  斎: "さい",
  齊: "さい",
  斉: "さい",
  坂: "さか",
  阪: "さか",
  酒: "さか",
  鮫: "さめ",
  笹: "ささ",
  沢: "さわ",
  澤: "さわ",
  桜: "さくら",
  崎: "さき",
  関: "せき",
  瀬: "せ",
  曽: "そ",
  園: "その",
  杉: "すぎ",
  鈴: "すず",
  須: "す",
  柴: "しば",
  島: "しま",
  嶋: "しま",
  白: "しら",
  品: "しな",
  篠: "しの",
  志: "し",
  塩: "しお",
  下: "しも",
  庄: "しょう",
  田: "た",
  丹: "たん",
  戸: "と",
  外: "と",
  富: "とみ",
  鳥: "とり",
  土: "つち",
  塚: "つか",
  津: "つ",
  筒: "つつ",
  坪: "つぼ",
  鶴: "つる",
  寺: "てら",
  手: "て",
  高: "たか",
  竹: "たけ",
  武: "たけ",
  立: "たち",
  谷: "たに",
  玉: "たま",
  多: "た",
  滝: "たき",
  千: "ち",
  近: "ちか",
  辻: "つじ",
  堤: "つつみ",
  俵: "たわら",
  中: "なか",
  仲: "なか",
  永: "なが",
  長: "なが",
  夏: "なつ",
  成: "なり",
  名: "な",
  納: "のう",
  野: "の",
  能: "の",
  西: "にし",
  沼: "ぬま",
  根: "ね",
  二: "に",
  仁: "に",
  難: "なん",
  波: "なみ",
  浜: "はま",
  原: "はら",
  林: "はやし",
  橋: "はし",
  畑: "はた",
  羽: "は",
  萩: "はぎ",
  服: "は",
  早: "はや",
  花: "はな",
  半: "はん",
  馬: "ば",
  伴: "ばん",
  日: "ひ",
  平: "ひら",
  広: "ひろ",
  菱: "ひし",
  藤: "ふじ",
  福: "ふく",
  古: "ふる",
  船: "ふな",
  舟: "ふな",
  星: "ほし",
  堀: "ほり",
  細: "ほそ",
  松: "まつ",
  丸: "まる",
  黛: "まゆ",
  森: "もり",
  村: "むら",
  室: "むろ",
  宮: "みや",
  三: "み",
  水: "みず",
  湊: "みなと",
  峰: "みね",
  元: "もと",
  望: "もち",
  茂: "も",
  守: "もり",
  前: "まえ",
  牧: "まき",
  増: "ます",
  町: "まち",
  的: "まと",
  万: "まん",
  南: "みなみ",
  皆: "みな",
  御: "み",
  山: "やま",
  矢: "や",
  八: "や",
  柳: "やな",
  横: "よこ",
  吉: "よし",
  芳: "よし",
  米: "よね",
  湯: "ゆ",
  若: "わか",
  脇: "わき",
  和: "わ",
  渡: "わた",
  鷲: "わし",
  輪: "わ",
  団: "だん",
}

/** カタカナ表記の外国人騎手。姓名の先頭ではなく通称の行に寄せる。 */
const FOREIGN: [string, string][] = [
  ["ルメール", "ル"],
  ["デットーリ", "デ"],
  ["デムーロ", "デ"],
  ["バルザローナ", "バ"],
  ["モレイラ", "モ"],
  ["マーフィー", "マ"],
  ["ビュイック", "ビ"],
  ["スミヨン", "ス"],
  ["レーン", "レ"],
  ["ムーア", "ム"],
]

function coreName(name: string) {
  return name.normalize("NFKC").trim().replace(/^[A-Za-z]+[.・･]\s*/, "")
}

function foreignInitial(name: string) {
  const text = name.normalize("NFKC")
  for (const [token, initial] of FOREIGN) {
    const at = text.indexOf(token)
    if (at < 0) continue
    const before = text.slice(0, at)
    if (before === "" || /[A-Za-z][.・･\s]*$/.test(before) || /^[\u30A0-\u30FF\u3040-\u309F・\s]*$/.test(before)) {
      return initial
    }
  }
  return null
}

function firstChar(text: string) {
  for (const ch of text) {
    if (ch === "・" || ch === " " || ch === "　" || ch === "." || ch === "･") continue
    return ch
  }
  return null
}

function extraYomi(name: string) {
  const text = coreName(name)
  for (const [prefix, yomi] of EXCEPTIONS) {
    if (text.startsWith(prefix)) return yomi
  }
  const ch = firstChar(text)
  if (ch && KANJI_YOMI[ch]) return KANJI_YOMI[ch]
  return null
}

function firstKana(name: string) {
  const text = coreName(name)
  for (const ch of text) {
    if (ch === "・" || ch === " " || ch === "　" || ch === "." || ch === "･") continue
    if (ROW_OF[ch]) return ch
    return null
  }
  return null
}

/** ひらがな・カタカナを同一視し、全角英数は半角小文字に揃える。 */
export function foldKana(value: string) {
  const text = value.normalize("NFKC").toLowerCase()
  let out = ""
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    if (code >= 0x3041 && code <= 0x3096) out += String.fromCodePoint(code + 0x60)
    else out += ch
  }
  return out
}

export function classifyName(name: string): { row: GojuonRow | null; hay: string } {
  const normalized = name.normalize("NFKC").trim()
  const folded = foldKana(normalized)
  const yomi = extraYomi(normalized)
  const head = foreignInitial(normalized) ?? (yomi ? [...yomi][0] : null) ?? firstKana(normalized)
  const row = head ? (ROW_OF[head] ?? null) : null
  const foldedYomi = yomi ? foldKana(yomi) : ""
  const hay = foldedYomi && !folded.includes(foldedYomi) ? `${folded} ${foldedYomi}` : folded
  return { row, hay }
}

export function matchesQuery(hay: string, query: string) {
  const needle = foldKana(query.trim())
  return needle.length === 0 || hay.includes(needle)
}
