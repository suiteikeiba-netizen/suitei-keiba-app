const KATAKANA_ONLY = /^[\u30A0-\u30FFー]+$/

/** 全角・半角、空白、ピリオド等の表記揺れを吸収した文字列 */
export function normalizeJockeyInput(raw: string) {
  return raw.normalize("NFKC").replace(/[\s\u3000]+/g, "").trim()
}

/**
 * 騎手名から検索・比較用のコア名を抽出する。
 * 例: "Ｃ．ルメール" / "C.ルメール" / "ル メール" -> "ルメール"
 */
export function jockeyCoreName(raw: string) {
  const nfkc = normalizeJockeyInput(raw)
  if (!nfkc) return ""
  const strippedInitial = nfkc.replace(/^[A-Za-z]+[.・･]+/, "")
  const core = strippedInitial.replace(/[.・･]+/g, "")
  return core || nfkc.replace(/[.・･]+/g, "")
}

/** JRA-VAN略称・外国人騎手表記揺れを含むDB一致候補 */
export function jockeyQueryVariants(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const nfkc = trimmed.normalize("NFKC").trim()
  const compact = normalizeJockeyInput(trimmed)
  const core = jockeyCoreName(trimmed)

  const set = new Set<string>([trimmed, nfkc, compact])

  // C.デム / M.デム（デムーロ兄弟）はイニシャルを残した略称も含める
  if (core === "デム" || core === "デムーロ") {
    const initial = /^[A-Za-z]/.exec(nfkc)?.[0]?.toUpperCase() ?? ""
    if (initial === "C") {
      for (const v of ["Ｃ．デム", "C.デム", "Ｃ．デムーロ", "C.デムーロ"]) set.add(v)
    } else if (initial === "M") {
      for (const v of ["Ｍ．デム", "M.デム", "デムーロ", "Ｍ．デムーロ", "M.デムーロ"]) set.add(v)
    } else {
      for (const v of ["デムーロ", "Ｍ．デム", "M.デム", "Ｍ．デムーロ", "M.デムーロ"]) set.add(v)
    }
    return [...set].filter(Boolean)
  }

  if (core) set.add(core)

  // JRA-VAN の4文字略称（マーカンド -> マーカン 等）
  if (core && KATAKANA_ONLY.test(core) && core.length > 4) {
    set.add(core.slice(0, 4))
  }

  // 外国人名手のイニシャル付き表記（例: ルメール -> Ｃ．ルメール / C.ルメール）
  if (core === "ルメール") {
    set.add("Ｃ．ルメール")
    set.add("C.ルメール")
  } else if (core === "モレイラ") {
    set.add("Ｊ．モレイラ")
    set.add("J.モレイラ")
  } else if (core === "ムーア") {
    set.add("Ｒ．ムーア")
    set.add("R.ムーア")
  }

  return [...set].filter(Boolean)
}

/** `race_entries` と `upcoming_races` の騎手表記揺れを同一視するキー */
export function jockeyCanonicalKey(raw: string): string {
  const nfkc = normalizeJockeyInput(raw)
  if (!nfkc) return ""
  const core = jockeyCoreName(raw)
  if (core === "デム" || core === "デムーロ") {
    const initial = /^[A-Za-z]/.exec(nfkc)?.[0]?.toUpperCase() ?? ""
    if (initial === "C") return "C.デムーロ"
    return "M.デムーロ"
  }
  if (core === "マーカンド" || core === "マーカン") return "マーカン"
  return core
}

export function sameJockeyName(a: string, b: string) {
  const ka = jockeyCanonicalKey(a)
  const kb = jockeyCanonicalKey(b)
  return Boolean(ka) && ka === kb
}
