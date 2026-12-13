/**
 * 画面の買い目行。基本の固定買い目は roi-records の枠と同じ組み合わせだけを書く。
 * 別枠プランは settleStatPlan が数える券だけを書く。
 */

export type LineTicket = {
  kind: string
  horses: number[]
}

const QUINELLA = [
  [0, 1],
  [0, 2],
]
const EXACTA = [
  [0, 1],
  [0, 2],
]
const TRIO = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 1, 4],
  [0, 1, 5],
  [0, 2, 3],
  [0, 2, 4],
  [0, 2, 5],
]
const TRIFECTA = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 1, 4],
  [0, 1, 5],
  [0, 2, 1],
  [0, 2, 3],
  [0, 2, 4],
  [0, 2, 5],
]

function pick(numbers: number[], slots: number[][]) {
  return slots.map((combo) => combo.map((slot) => numbers[slot]!))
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

/**
 * 固定の3連は中身の組み合わせを変えず、1列目・2列目・3列目のフォーメーションで書く。
 * 3連複は ◎ － ○▲ － ○▲☆△×、3連単は ◎ → ○▲ → ○▲☆△×。点数は従来の枠のまま。
 */
function formationFixedLine(title: string, numbers: number[], points: number, ordered: boolean) {
  const sep = ordered ? " → " : " － "
  const first = numbers[0]
  const second = `${numbers[1]}, ${numbers[2]}`
  const third = numbers.slice(1).join(", ")
  return `【${title}】${first}${sep}${second}${sep}${third}（フォーメーション${points}点）`
}

/** 印6頭の並びから、固定買い目の集計と同じ券面を返す。見送りと馬番不足は0点。 */
export function formatFixedPlan(numbers: number[], strategyKind: string | null | undefined): string[] {
  if (strategyKind === "pass") return ["見送り推奨のため、基本の固定買い目には入れません。"]
  if (numbers.length < 6 || numbers.some((num) => !Number.isInteger(num) || num <= 0)) {
    return ["馬番が6頭揃わないため、基本の固定買い目には入れません。"]
  }
  const trio = pick(numbers, TRIO)
  const trifecta = pick(numbers, TRIFECTA)
  const lines = [
    `【単勝】${numbers[0]}（1点）`,
    `【複勝】${numbers[0]}（1点）`,
    wheelLine("馬連", pick(numbers, QUINELLA), false),
    orderedGroups("馬単", pick(numbers, EXACTA)),
    formationFixedLine("3連複", numbers, trio.length, false),
    formationFixedLine("3連単", numbers, trifecta.length, true),
    "合計：21点",
  ]
  return lines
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
