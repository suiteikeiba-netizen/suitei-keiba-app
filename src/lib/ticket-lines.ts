/**
 * 統計買い目プラン（stat-plan.ts）の券配列を、集計対象の点数と一致する表示行へ整形する。
 */

export type LineTicket = {
  kind: string
  horses: number[]
}

function wheelLine(title: string, combos: number[][], ordered: boolean) {
  if (combos.length === 0) return ""
  const axis = combos[0]?.[0]
  const wheeled =
    combos.length >= 1 &&
    combos.every((combo) => combo.length === 2 && combo[0] === axis) &&
    new Set(combos.map((combo) => combo[1])).size === combos.length
  if (wheeled && axis !== undefined) {
    const partners = combos.map((combo) => combo[1]).join(", ")
    const name = combos.length >= 2 ? `${title}流し` : title
    if (ordered) return `【${name}】${axis} → ${partners}（${combos.length}点）`
    return `【${name}】${axis} － ${partners}（${combos.length}点）`
  }
  // 2頭軸フォーメーション（馬連: 軸1, 軸2 － プール ／ 馬単: 軸1, 軸2 → プール）
  if (combos.length >= 3 && combos.every((combo) => combo.length === 2)) {
    const firsts: number[] = []
    const pool: number[] = []
    for (const [a, b] of combos) {
      if (!firsts.includes(a!)) firsts.push(a!)
      if (!pool.includes(a!)) pool.push(a!)
      if (!pool.includes(b!)) pool.push(b!)
    }
    if (firsts.length === 2 && pool.length >= 3) {
      const actualKeys = new Set(
        combos.map((c) => (ordered ? `${c[0]}>${c[1]}` : [c[0]!, c[1]!].sort((x, y) => x - y).join("-")))
      )
      const expectedKeys = new Set<string>()
      for (const a of firsts) {
        for (const b of pool) {
          if (a === b) continue
          expectedKeys.add(ordered ? `${a}>${b}` : [a, b].sort((x, y) => x - y).join("-"))
        }
      }
      if (expectedKeys.size === actualKeys.size && [...expectedKeys].every((k) => actualKeys.has(k))) {
        const joiner = ordered ? " → " : " － "
        return `【${title}フォーメーション】${firsts.join(", ")}${joiner}${pool.join(", ")}（${combos.length}点）`
      }
    }
  }
  const sep = ordered ? "→" : "－"
  const body = combos.map((combo) => combo.join(sep)).join(", ")
  return `【${title}】${body}（${combos.length}点）`
}

function formation3Line(title: string, combos: number[][], ordered: boolean): string | null {
  if (combos.length === 0 || !combos.every((c) => c.length === 3)) return null

  const actualKeys = new Set(
    combos.map((c) => (ordered ? c.join("-") : [...c].sort((a, b) => a - b).join("-")))
  )

  // 1頭軸フォーメーション（3連単 T1: ◎ → ○,▲,☆ → ○,▲,☆,△ 等）
  const axis = combos[0]![0]!
  if (combos.every((c) => c[0] === axis)) {
    // 3連複 F2: 2頭軸流し（◎, ○ － ▲, ☆, △）
    const secondAxis = combos[0]![1]!
    if (!ordered && combos.every((c) => c[1] === secondAxis)) {
      const thirds: number[] = []
      for (const [, , t] of combos) {
        if (!thirds.includes(t!)) thirds.push(t!)
      }
      if (thirds.length === combos.length && thirds.length >= 1) {
        return `【${title}フォーメーション】${axis}, ${secondAxis} － ${thirds.join(", ")}（${combos.length}点）`
      }
    }

    const secondSet: number[] = []
    const thirdSet: number[] = []
    for (const [, s, t] of combos) {
      if (!secondSet.includes(s!)) secondSet.push(s!)
      if (!thirdSet.includes(t!)) thirdSet.push(t!)
    }
    const mergedThird: number[] = []
    for (const n of secondSet) {
      if (!mergedThird.includes(n)) mergedThird.push(n)
    }
    for (const n of thirdSet) {
      if (!mergedThird.includes(n)) mergedThird.push(n)
    }

    const expectedKeys = new Set<string>()
    for (const s of secondSet) {
      for (const t of mergedThird) {
        if (s === t || s === axis || t === axis) continue
        const key = ordered ? `${axis}-${s}-${t}` : [axis, s, t].sort((a, b) => a - b).join("-")
        expectedKeys.add(key)
      }
    }
    if (expectedKeys.size === actualKeys.size && [...expectedKeys].every((k) => actualKeys.has(k))) {
      const joiner = ordered ? " → " : " － "
      return `【${title}フォーメーション】${axis}${joiner}${secondSet.join(", ")}${joiner}${mergedThird.join(", ")}（${combos.length}点）`
    }
  }

  // 3連複 F3: 2頭1列目フォーメーション（[◎, ○] － [◎, ○, ▲] － [▲, ☆, △]）
  if (!ordered) {
    const firstCol: number[] = []
    const secondCol: number[] = []
    const thirdCol: number[] = []
    for (const [f, s, t] of combos) {
      if (!firstCol.includes(f!)) firstCol.push(f!)
      if (!secondCol.includes(s!)) secondCol.push(s!)
      if (!thirdCol.includes(t!)) thirdCol.push(t!)
    }
    const mergedSecond: number[] = [...firstCol]
    for (const n of secondCol) {
      if (!mergedSecond.includes(n)) mergedSecond.push(n)
    }
    const expectedKeys = new Set<string>()
    for (const f of firstCol) {
      for (const s of mergedSecond) {
        for (const t of thirdCol) {
          if (f === s || f === t || s === t) continue
          expectedKeys.add([f, s, t].sort((a, b) => a - b).join("-"))
        }
      }
    }
    if (expectedKeys.size === actualKeys.size && [...expectedKeys].every((k) => actualKeys.has(k))) {
      return `【${title}フォーメーション】${firstCol.join(", ")} － ${mergedSecond.join(", ")} － ${thirdCol.join(", ")}（${combos.length}点）`
    }
  }

  return null
}

function orderedGroups(title: string, combos: number[][]) {
  if (title === "馬単") return wheelLine("馬単", combos, true)
  if (title === "3連単") {
    const formed = formation3Line("3連単", combos, true)
    if (formed) return formed
  }
  const groups: { prefix: number[]; tails: number[] }[] = []
  for (const combo of combos) {
    const prefix = combo.slice(0, -1)
    const key = prefix.join(",")
    const found = groups.find((group) => group.prefix.join(",") === key)
    if (found) found.tails.push(combo[combo.length - 1]!)
    else groups.push({ prefix, tails: [combo[combo.length - 1]!] })
  }
  const parts = groups.map((group) => {
    const head = group.prefix.map((num, index) => `${index + 1}着${num}`).join("・")
    return `${head}・${group.prefix.length + 1}着${group.tails.join(", ")}`
  })
  return `【${title}】${parts.join(" ／ ")}（${combos.length}点）`
}

function kindLine(kind: string, combos: number[][]) {
  if (kind === "単勝" || kind === "複勝") {
    const nums = combos.map((combo) => combo[0]).filter((num) => num !== undefined)
    return `【${kind}】${nums.join(", ")}（${combos.length}点）`
  }
  if (kind === "馬単" || kind === "3連単") return orderedGroups(kind, combos)
  if (kind === "馬連" || kind === "ワイド") return wheelLine(kind, combos, false)
  if (kind === "3連複") {
    const formed = formation3Line("3連複", combos, false)
    if (formed) return formed
  }
  const body = combos.map((combo) => combo.join("－")).join(", ")
  return `【${kind}】${body}（${combos.length}点）`
}

/** 別枠プランの券配列を、集計対象の点数と一致する行にする。 */
export function formatStatTicketLines(tickets: LineTicket[]): string[] {
  const ready = tickets.filter((ticket) => ticket.horses.length > 0 && ticket.horses.every((num) => num > 0))
  if (ready.length === 0) return []
  const order = ["単勝", "複勝", "ワイド", "馬連", "馬単", "3連複", "3連単"]
  const lines: string[] = []
  for (const kind of order) {
    const combos = ready.filter((ticket) => ticket.kind === kind).map((ticket) => ticket.horses)
    if (combos.length === 0) continue
    lines.push(kindLine(kind, combos))
  }
  lines.push(`合計：${ready.length}点`)
  return lines
}
