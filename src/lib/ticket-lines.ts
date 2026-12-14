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
    const name = !ordered && combos.length >= 2 ? `${title}流し` : title
    const joiner = ordered ? "・2着" : " － "
    if (ordered) return `【${name}】1着${axis}・2着${partners}（${combos.length}点）`
    return `【${name}】${axis}${joiner}${partners}（${combos.length}点）`
  }
  const dash = "－"
  const body = combos.map((combo) => combo.join(dash)).join(", ")
  return `【${title}】${body}（${combos.length}点）`
}

function orderedGroups(title: string, combos: number[][]) {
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
  const body = combos.map((combo) => combo.join("－")).join(", ")
  return `【${kind}】${body}（${combos.length}点）`
}

/** 別枠プランの券配列を、集計対象の点数と一致する行にする。 */
export function formatStatTicketLines(tickets: LineTicket[]): string[] {
  const ready = tickets.filter((ticket) => ticket.horses.length > 0 && ticket.horses.every((num) => num > 0))
  if (ready.length === 0) return []
  const order = ["単勝", "複勝", "ワイド", "馬連", "3連複", "馬単", "3連単"]
  const lines: string[] = []
  for (const kind of order) {
    const combos = ready.filter((ticket) => ticket.kind === kind).map((ticket) => ticket.horses)
    if (combos.length === 0) continue
    lines.push(kindLine(kind, combos))
  }
  lines.push(`合計：${ready.length}点`)
  return lines
}
