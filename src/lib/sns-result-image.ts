import type { ExpectancyPick } from "@/lib/expectancy"
import { buildGradedResultCaption, buildGradedResultReflection, expectancyResultStats } from "@/lib/result-caption"
import { siteHostLabel } from "@/lib/share"
import type { UpcomingRace } from "@/lib/upcoming"

/** 結果報告画像。予測・出馬表の計算には関与しない。 */
const IG_WIDTH = 1080
const IG_HEIGHT = 1350
const X_RESULT_WIDTH = 1080
const X_RESULT_HEIGHT = 1350

const GREEN = "#14382f"
const GREEN_DEEP = "#102820"
const PANEL = "#1b4332"
const GOLD = "#c6a15a"
const GOLD_BRIGHT = "#e4c56a"
const IVORY = "#f6f3ea"
const MUTED = "rgba(246,243,234,0.72)"
const LINE = "rgba(198,161,90,0.45)"
const FONT = '"Yu Gothic", "Yu Gothic UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif'
function siteLabel() {
  return siteHostLabel()
}

function resultFooter() {
  const host = siteLabel()
  return host
    ? `全頭AIスコア・21.9万走実測データは「翠蹄」で無料公開中 ｜ ${host}`
    : "全頭AIスコア・21.9万走実測データは「翠蹄」で無料公開中"
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"]

/** 2026/12/12 中京11R 中日新聞杯。発走前ロック印と確定着順。 */
const CHUNICHI_DATE = "2026年12月12日（土）"
const CHUNICHI_MEETING = "中京11R"
const CHUNICHI_REFLECTION =
  "◎12番1着的中／無印の継続騎乗・期待値100%超え穴馬10番・1番を取りこぼし、今夜新ロジックへ刷新"

const CHUNICHI_MARKS: Array<{ mark: string; number: number; name: string; finish: number | null }> = [
  { mark: "◎", number: 12, name: "ライヒスアドラー", finish: 1 },
  { mark: "○", number: 17, name: "", finish: null },
  { mark: "▲", number: 7, name: "", finish: null },
  { mark: "☆", number: 6, name: "", finish: null },
  { mark: "△", number: 5, name: "", finish: null },
  { mark: "×", number: 11, name: "", finish: null },
]

const CHUNICHI_ORDER: Array<{ finish: number; number: number; name: string }> = [
  { finish: 1, number: 12, name: "ライヒスアドラー" },
  { finish: 2, number: 10, name: "キングズパレス" },
  { finish: 3, number: 1, name: "レディーヴァリュ" },
]

export function showChunichiResultButtons(raceName: string, meetingDate?: string) {
  if (!raceName.includes("中日新聞杯")) return false
  if (!meetingDate) return true
  return meetingDate.slice(0, 10) === "2026-12-12"
}

function cut(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text
  let next = text
  while (next.length > 1 && ctx.measureText(`${next}…`).width > max) next = next.slice(0, -1)
  return `${next}…`
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = []
  let current = ""
  for (const ch of text) {
    const next = current + ch
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current)
      current = ch
    } else {
      current = next
    }
  }
  if (current) lines.push(current)
  return lines
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function paintBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.fillStyle = GREEN
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = GOLD
  ctx.fillRect(0, 0, width, 8)
  ctx.fillRect(0, height - 8, width, 8)
  ctx.strokeStyle = LINE
  ctx.lineWidth = 2
  ctx.strokeRect(28, 28, width - 56, height - 56)
}

function formatMeetingDate(fileDate: string, dateLabel: string) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fileDate)
  if (!matched) return dateLabel
  const year = Number(matched[1])
  const month = Number(matched[2])
  const day = Number(matched[3])
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? ""
  return `${year}年${month}月${day}日（${weekday}）`
}

function resultMoney(value: number | null | undefined, scratched?: boolean) {
  if (scratched) return "返還"
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "0円"
  return `${Math.round(value).toLocaleString("ja-JP")}円`
}

function drawStatCell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string
) {
  ctx.fillStyle = "rgba(198,161,90,0.12)"
  roundRect(ctx, x, y, w, h, 16)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `600 22px ${FONT}`
  ctx.fillText(label, x + w / 2, y + 30)
  ctx.fillStyle = IVORY
  ctx.font = `700 40px ${FONT}`
  ctx.fillText(value, x + w / 2, y + 74)
  ctx.textAlign = "left"
  ctx.textBaseline = "alphabetic"
}

function drawExpectancyResult(
  canvas: HTMLCanvasElement,
  input: { dateLabel: string; fileDate: string; picks: ExpectancyPick[] }
) {
  canvas.width = IG_WIDTH
  canvas.height = IG_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  paintBackdrop(ctx, IG_WIDTH, IG_HEIGHT)
  const totals = expectancyResultStats(input.picks)
  const picks = input.picks.slice(0, 10)
  if (!totals) return

  ctx.textBaseline = "top"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `600 24px ${FONT}`
  ctx.fillText("RESULT REPORT", 64, 52)
  ctx.fillStyle = IVORY
  ctx.font = `700 48px ${FONT}`
  ctx.fillText("注目馬10選 結果報告", 64, 88)
  ctx.fillStyle = GOLD
  ctx.font = `600 28px ${FONT}`
  ctx.fillText(formatMeetingDate(input.fileDate, input.dateLabel), 64, 152)

  const statY = 204
  const statH = 112
  const gap = 16
  const statW = (IG_WIDTH - 128 - gap * 2) / 3
  drawStatCell(ctx, 64, statY, statW, statH, "馬券内率", `${totals.placeRate.toFixed(1)}%`)
  drawStatCell(ctx, 64 + statW + gap, statY, statW, statH, "複勝回収率", `${totals.placeRoi.toFixed(1)}%`)
  drawStatCell(ctx, 64 + (statW + gap) * 2, statY, statW, statH, "単勝回収率", `${totals.winRoi.toFixed(1)}%`)

  const summary = `全${totals.field}頭基準／馬券内率${totals.placeRate.toFixed(1)}%／複勝回収率${totals.placeRoi.toFixed(1)}%／単勝回収率${totals.winRoi.toFixed(1)}%`
  ctx.textBaseline = "top"
  ctx.textAlign = "center"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `600 24px ${FONT}`
  ctx.fillText(cut(ctx, summary, IG_WIDTH - 128), IG_WIDTH / 2, 332)
  ctx.textAlign = "left"

  const headerY = 372
  ctx.textBaseline = "top"
  ctx.fillStyle = GOLD
  ctx.font = `600 20px ${FONT}`
  ctx.fillText("注目", 72, headerY)
  ctx.fillText("レース / 馬名", 148, headerY)
  ctx.textAlign = "right"
  ctx.fillText("着順", 742, headerY)
  ctx.fillText("単勝", 890, headerY)
  ctx.fillText("複勝", 1016, headerY)
  ctx.textAlign = "left"
  ctx.fillStyle = LINE
  ctx.fillRect(64, headerY + 32, IG_WIDTH - 128, 1)

  const rowTop = 418
  const rowH = 78
  picks.forEach((pick, index) => {
    const y = rowTop + index * rowH
    if (index % 2 === 0) {
      ctx.fillStyle = "rgba(16,40,32,0.35)"
      ctx.fillRect(56, y - 6, IG_WIDTH - 112, rowH)
    }
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(96, y + 30, 22, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = GREEN_DEEP
    ctx.font = `700 22px ${FONT}`
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(String(pick.place), 96, y + 31)
    ctx.textAlign = "left"
    ctx.textBaseline = "top"

    ctx.fillStyle = GOLD_BRIGHT
    ctx.font = `600 18px ${FONT}`
    ctx.fillText(`${pick.venue}${pick.raceNo}R`, 136, y + 4)
    ctx.fillStyle = IVORY
    ctx.font = `700 28px ${FONT}`
    const name = pick.number >= 1 && pick.number <= 18 ? `${pick.number}番  ${pick.name}` : `未定 ${pick.name}`
    ctx.fillText(cut(ctx, name, 430), 136, y + 30)

    const finish = typeof pick.finish === "number" && pick.finish > 0 ? pick.finish : null
    const finishLabel = pick.scratched ? "取消・除外" : finish === null ? "未確定" : `${finish}着`
    ctx.textAlign = "right"
    ctx.textBaseline = "middle"
    ctx.font = `700 ${pick.scratched ? 20 : 26}px ${FONT}`
    ctx.fillStyle = finish !== null && finish <= 3 ? GOLD_BRIGHT : MUTED
    ctx.fillText(finishLabel, 742, y + 32)
    ctx.font = `600 22px ${FONT}`
    ctx.fillStyle = IVORY
    ctx.fillText(pick.scratched || finish === null ? (pick.scratched ? "返還" : "―") : resultMoney(pick.winPayout), 890, y + 32)
    ctx.fillText(pick.scratched || finish === null ? (pick.scratched ? "返還" : "―") : resultMoney(pick.placePayout), 1016, y + 32)
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
  })

  ctx.fillStyle = LINE
  ctx.fillRect(64, 1236, IG_WIDTH - 128, 1)
  ctx.fillStyle = GOLD
  ctx.font = `600 22px ${FONT}`
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillText(siteLabel(), IG_WIDTH / 2, 1258)
  ctx.textAlign = "left"
}

function drawMarkLine(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  maxWidth: number,
  row: (typeof CHUNICHI_MARKS)[number],
  compact: boolean
) {
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 ${compact ? 28 : 36}px ${FONT}`
  ctx.fillText(row.mark, x, y)
  ctx.fillStyle = IVORY
  ctx.font = `700 ${compact ? 24 : 30}px ${FONT}`
  const head = row.number >= 1 && row.number <= 18 ? `${row.number}番` : "未定"
  ctx.fillText(head, x + (compact ? 40 : 52), y)
  const headWidth = ctx.measureText(head).width
  if (row.name) {
    ctx.font = `600 ${compact ? 22 : 28}px ${FONT}`
    ctx.fillText(cut(ctx, row.name, maxWidth - headWidth - (compact ? 92 : 120)), x + (compact ? 48 : 60) + headWidth, y)
  }
  if (row.finish === 1) {
    ctx.textAlign = "right"
    ctx.fillStyle = GOLD_BRIGHT
    ctx.font = `700 ${compact ? 20 : 24}px ${FONT}`
    ctx.fillText("1着", x + maxWidth, y)
    ctx.textAlign = "left"
  }
  ctx.textBaseline = "alphabetic"
}

function drawChunichiInstagram(canvas: HTMLCanvasElement) {
  canvas.width = IG_WIDTH
  canvas.height = IG_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  paintBackdrop(ctx, IG_WIDTH, IG_HEIGHT)

  ctx.textBaseline = "top"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `600 24px ${FONT}`
  ctx.fillText("G3 RESULT", 72, 56)
  ctx.fillStyle = IVORY
  ctx.font = `700 52px ${FONT}`
  ctx.fillText("中日新聞杯 結果報告", 72, 96)
  ctx.fillStyle = GOLD
  ctx.font = `600 28px ${FONT}`
  ctx.fillText(`${CHUNICHI_DATE}   ${CHUNICHI_MEETING}`, 72, 168)

  ctx.fillStyle = PANEL
  roundRect(ctx, 64, 224, IG_WIDTH - 128, 430, 20)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 26px ${FONT}`
  ctx.fillText("確定印", 92, 248)
  CHUNICHI_MARKS.forEach((row, index) => {
    drawMarkLine(ctx, 100, 318 + index * 52, IG_WIDTH - 220, row, false)
  })

  ctx.fillStyle = PANEL
  roundRect(ctx, 64, 678, IG_WIDTH - 128, 250, 20)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.stroke()
  ctx.textBaseline = "top"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 26px ${FONT}`
  ctx.fillText("確定着順", 92, 702)

  const cardGap = 16
  const cardW = (IG_WIDTH - 184 - cardGap * 2) / 3
  CHUNICHI_ORDER.forEach((row, index) => {
    const x = 92 + index * (cardW + cardGap)
    ctx.fillStyle = "rgba(198,161,90,0.14)"
    roundRect(ctx, x, 752, cardW, 140, 14)
    ctx.fill()
    ctx.textAlign = "center"
    ctx.fillStyle = GOLD_BRIGHT
    ctx.font = `700 22px ${FONT}`
    ctx.fillText(`${row.finish}着`, x + cardW / 2, 768)
    ctx.fillStyle = IVORY
    ctx.font = `700 36px ${FONT}`
    ctx.fillText(row.number >= 1 && row.number <= 18 ? `${row.number}番` : "未定", x + cardW / 2, 804)
    ctx.font = `600 22px ${FONT}`
    ctx.fillText(cut(ctx, row.name, cardW - 24), x + cardW / 2, 852)
    ctx.textAlign = "left"
  })

  ctx.fillStyle = GREEN_DEEP
  roundRect(ctx, 64, 954, IG_WIDTH - 128, 250, 20)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.stroke()
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 26px ${FONT}`
  ctx.fillText("反省ポイント", 92, 978)
  ctx.fillStyle = IVORY
  ctx.font = `600 28px ${FONT}`
  const lines = wrapText(ctx, CHUNICHI_REFLECTION, IG_WIDTH - 200)
  lines.forEach((line, index) => {
    ctx.fillText(line, 92, 1030 + index * 44)
  })

  ctx.fillStyle = GOLD
  ctx.font = `600 22px ${FONT}`
  ctx.textAlign = "center"
  ctx.fillText(siteLabel(), IG_WIDTH / 2, 1248)
  ctx.textAlign = "left"
}

function drawChunichiX(canvas: HTMLCanvasElement) {
  // X用結果報告カードもスマホタイムラインで見やすい縦長（1080×1350）に統一
  drawChunichiInstagram(canvas)
}

function downloadCanvas(canvas: HTMLCanvasElement, filename: string) {
  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }, "image/png")
}

export function chunichiLockedCaption(race?: UpcomingRace | null) {
  const horses = race?.horses
  const results =
    race?.results && race.results.some((row) => row.finish > 0)
      ? race.results
      : CHUNICHI_ORDER.map((row) => ({
          finish: row.finish,
          number: row.number,
          gate: 0,
          name: row.name,
          timeSec: null,
          popularity: null,
          winOdds: null,
        }))
  return buildGradedResultCaption({
    raceName: "中日新聞杯",
    marks: CHUNICHI_MARKS.map((mark) => ({
      mark: mark.mark,
      number: mark.number,
      name: horses?.find((horse) => horse.number === mark.number)?.name ?? mark.name,
    })),
    results,
    horses,
    payouts: race?.payouts,
  })
}

export function renderExpectancyResultCardDataUrl(input: {
  dateLabel: string
  fileDate: string
  picks: ExpectancyPick[]
}): string {
  const canvas = document.createElement("canvas")
  drawExpectancyResult(canvas, input)
  return canvas.toDataURL("image/png")
}

export function downloadExpectancyResultCard(input: { dateLabel: string; fileDate: string; picks: ExpectancyPick[] }) {
  const canvas = document.createElement("canvas")
  drawExpectancyResult(canvas, input)
  downloadCanvas(canvas, `expectancy-result-${input.fileDate || "card"}.png`)
}

export function downloadChunichiResultInstagram() {
  const canvas = document.createElement("canvas")
  drawChunichiInstagram(canvas)
  downloadCanvas(canvas, "chunichi-shimbun-hai-g3-result-ig.png")
}

export function downloadChunichiResultX() {
  const canvas = document.createElement("canvas")
  drawChunichiX(canvas)
  downloadCanvas(canvas, "chunichi-shimbun-hai-g3-result-x.png")
}

export type GradedResultCardInput = {
  race: UpcomingRace
  marks: Array<{ mark: string; number: number; name: string }>
  gradeLabel?: string
}

const IG_SQUARE = 1080

function formatDotDate(iso: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.slice(0, 10))
  return m ? `${m[1]}.${m[2]}.${m[3]}` : iso.slice(0, 10)
}

function summarizeHitBadge(
  race: UpcomingRace,
  marks: Array<{ mark: string; number: number; name: string }>
): string {
  const top3 = (race.results ?? []).filter((r) => r.finish >= 1 && r.finish <= 3)
  const first = top3.find((r) => r.finish === 1)
  const second = top3.find((r) => r.finish === 2)
  const honmei = marks.find((m) => m.mark === "◎")
  const topMarks = new Set(marks.filter((m) => ["◎", "○", "▲", "☆"].includes(m.mark)).map((m) => m.number))

  if (honmei && first && honmei.number === first.number) {
    if (second && topMarks.has(second.number)) return "【◎単複W的中・馬連ワイド的中】"
    return "【単勝・複勝 W的中】"
  }
  if (honmei && top3.some((r) => r.number === honmei.number)) {
    return "【◎複勝的中】"
  }
  if (first && topMarks.has(first.number)) {
    return "【上位印 1着的中】"
  }
  return "【確定結果レポート】"
}

function payoutLines(race: UpcomingRace): Array<{ kind: string; text: string }> {
  const payouts = race.payouts ?? []
  const kinds = ["単勝", "複勝", "馬連", "ワイド", "3連複"] as const
  const out: Array<{ kind: string; text: string }> = []
  for (const kind of kinds) {
    const items = payouts.filter((p) => p.type === kind && Number.isFinite(p.payout) && p.payout > 0)
    if (items.length === 0) continue
    const joined = items
      .slice(0, kind === "複勝" || kind === "ワイド" ? 3 : 1)
      .map((p) => `${p.combo} ${Math.round(p.payout).toLocaleString("ja-JP")}円`)
      .join(" ／ ")
    out.push({ kind, text: joined })
  }
  return out
}

function drawGradedResultX(canvas: HTMLCanvasElement, input: GradedResultCardInput) {
  const { race, marks, gradeLabel } = input
  const W = X_RESULT_WIDTH
  const H = X_RESULT_HEIGHT
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  paintBackdrop(ctx, W, H)
  ctx.textBaseline = "top"

  // ヘッダー
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 20px ${FONT}`
  ctx.fillText(`SUITEI TURF LAB ｜ 重賞レース確定結果レポート（${formatDotDate(race.meetingDate)}）`, 60, 48)

  // レース名
  ctx.fillStyle = IVORY
  ctx.font = `800 44px ${FONT}`
  const raceTitle = `${race.venue}${race.raceNo}R ${race.raceName}${gradeLabel ? `（${gradeLabel}）` : ""}`
  ctx.fillText(cut(ctx, raceTitle, W - 120), 60, 88)

  ctx.fillStyle = MUTED
  ctx.font = `600 21px ${FONT}`
  ctx.fillText(`${race.surface}${race.distance}m ／ 馬場：${race.trackCondition}`, 60, 146)

  // 的中バッジ
  const badgeText = summarizeHitBadge(race, marks)
  ctx.fillStyle = GOLD_BRIGHT
  roundRect(ctx, 60, 184, W - 120, 48, 24)
  ctx.fill()
  ctx.fillStyle = GREEN_DEEP
  ctx.font = `800 24px ${FONT}`
  ctx.textAlign = "center"
  ctx.fillText(badgeText, W / 2, 195)
  ctx.textAlign = "left"

  const markByNum = new Map(marks.map((m) => [m.number, m.mark]))
  const top3 = (race.results ?? [])
    .filter((r) => r.finish >= 1 && r.finish <= 3)
    .sort((a, b) => a.finish - b.finish)

  // 確定着順パネル（1〜3着）
  const orderY = 250
  const rowStep = 86
  const rowH = 74
  const orderH = 60 + Math.max(1, top3.length) * rowStep
  ctx.fillStyle = PANEL
  roundRect(ctx, 60, orderY, W - 120, orderH, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 21px ${FONT}`
  ctx.fillText("確定着順（1着〜3着）", 86, orderY + 18)

  top3.forEach((row, idx) => {
    const y = orderY + 52 + idx * rowStep
    ctx.fillStyle = GREEN_DEEP
    roundRect(ctx, 82, y, W - 164, rowH, 12)
    ctx.fill()
    ctx.strokeStyle = idx === 0 ? GOLD_BRIGHT : LINE
    ctx.lineWidth = idx === 0 ? 2 : 1
    ctx.stroke()
    ctx.lineWidth = 1.5

    const mk = markByNum.get(row.number)
    ctx.fillStyle = GOLD_BRIGHT
    ctx.font = `800 24px ${FONT}`
    ctx.fillText(`${row.finish}着`, 104, y + 22)
    if (mk) {
      ctx.fillStyle = "#86EFAC"
      ctx.font = `800 24px ${FONT}`
      ctx.fillText(mk, 174, y + 22)
    }
    ctx.fillStyle = IVORY
    ctx.font = `800 28px ${FONT}`
    ctx.fillText(cut(ctx, `${row.number}番 ${row.name}`, 480), 218, y + 20)

    ctx.fillStyle = MUTED
    ctx.font = `600 19px ${FONT}`
    const popStr = row.popularity ? `${row.popularity}人気` : ""
    const oddsStr = row.winOdds ? `${row.winOdds.toFixed(1)}倍` : ""
    const info = [popStr, oddsStr].filter(Boolean).join(" ／ ")
    ctx.textAlign = "right"
    ctx.fillText(info, W - 104, y + 25)
    ctx.textAlign = "left"
  })

  // 確定払戻金パネル
  const payY = orderY + orderH + 20
  const lines = payoutLines(race)
  const payRowStep = 56
  const payH = 58 + Math.max(1, Math.min(5, lines.length)) * payRowStep
  ctx.fillStyle = PANEL
  roundRect(ctx, 60, payY, W - 120, payH, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 21px ${FONT}`
  ctx.fillText("確定払戻金（100円あたり）", 86, payY + 16)

  if (lines.length === 0) {
    ctx.fillStyle = MUTED
    ctx.font = `600 20px ${FONT}`
    ctx.fillText("払戻データ集計中", 90, payY + 62)
  } else {
    lines.slice(0, 5).forEach((item, idx) => {
      const y = payY + 52 + idx * payRowStep
      ctx.fillStyle = GREEN_DEEP
      roundRect(ctx, 82, y, W - 164, 46, 10)
      ctx.fill()
      ctx.fillStyle = GOLD_BRIGHT
      ctx.font = `700 19px ${FONT}`
      ctx.fillText(item.kind, 104, y + 12)
      ctx.fillStyle = IVORY
      ctx.font = `700 20px ${FONT}`
      ctx.fillText(cut(ctx, item.text, W - 304), 196, y + 11)
    })
  }

  // AIデータ振り返り・反省セクション（2〜3行）
  const refY = payY + payH + 20
  const refH = Math.max(186, H - refY - 82)
  ctx.fillStyle = GREEN_DEEP
  roundRect(ctx, 60, refY, W - 120, refH, 18)
  ctx.fill()
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 1.8
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText("AIデータ振り返り・反省", 86, refY + 18)

  const reflectionParagraphs = buildGradedResultReflection({
    marks,
    results: race.results ?? [],
    horses: race.horses,
  })
  ctx.fillStyle = IVORY
  ctx.font = `600 22px ${FONT}`
  const wrappedLines: string[] = []
  for (const para of reflectionParagraphs) {
    for (const line of wrapText(ctx, para, W - 172)) {
      if (wrappedLines.length < 3) wrappedLines.push(line)
    }
  }
  const maxLines = Math.min(3, Math.max(2, Math.floor((refH - 64) / 36)))
  wrappedLines.slice(0, maxLines).forEach((line, idx) => {
    ctx.fillText(line, 86, refY + 56 + idx * 38)
  })

  // フッター
  ctx.fillStyle = GOLD
  ctx.font = `600 18px ${FONT}`
  ctx.textAlign = "center"
  ctx.fillText(resultFooter(), W / 2, H - 54)
  ctx.textAlign = "left"
}

function drawGradedResultInstagram(
  canvas: HTMLCanvasElement,
  input: GradedResultCardInput,
  variant: "portrait" | "square"
) {
  const { race, marks, gradeLabel } = input
  const W = IG_WIDTH
  const H = variant === "square" ? IG_SQUARE : IG_HEIGHT
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  paintBackdrop(ctx, W, H)
  ctx.textBaseline = "top"

  // ヘッダー
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 20px ${FONT}`
  ctx.fillText(`SUITEI TURF LAB ｜ 重賞レース確定結果レポート（${formatDotDate(race.meetingDate)}）`, 60, 52)

  ctx.fillStyle = IVORY
  ctx.font = `800 44px ${FONT}`
  const raceTitle = `${race.venue}${race.raceNo}R ${race.raceName}${gradeLabel ? `（${gradeLabel}）` : ""}`
  ctx.fillText(cut(ctx, raceTitle, W - 120), 60, 96)

  ctx.fillStyle = MUTED
  ctx.font = `600 22px ${FONT}`
  ctx.fillText(`${race.surface}${race.distance}m ／ 馬場：${race.trackCondition}`, 60, 156)

  // 的中バッジ
  const badgeText = summarizeHitBadge(race, marks)
  ctx.fillStyle = GOLD_BRIGHT
  roundRect(ctx, 60, 198, W - 120, 52, 26)
  ctx.fill()
  ctx.fillStyle = GREEN_DEEP
  ctx.font = `800 26px ${FONT}`
  ctx.textAlign = "center"
  ctx.fillText(badgeText, W / 2, 211)
  ctx.textAlign = "left"

  const markByNum = new Map(marks.map((m) => [m.number, m.mark]))
  const top3 = (race.results ?? [])
    .filter((r) => r.finish >= 1 && r.finish <= 3)
    .sort((a, b) => a.finish - b.finish)

  // 確定着順パネル
  const orderY = 276
  const rowStep = variant === "square" ? 86 : 112
  const rowH = variant === "square" ? 74 : 96
  const orderH = 66 + top3.length * rowStep
  ctx.fillStyle = PANEL
  roundRect(ctx, 60, orderY, W - 120, orderH, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText("確定着順（1着〜3着）", 88, orderY + 20)

  top3.forEach((row, idx) => {
    const y = orderY + 58 + idx * rowStep
    ctx.fillStyle = GREEN_DEEP
    roundRect(ctx, 84, y, W - 168, rowH, 12)
    ctx.fill()
    ctx.strokeStyle = idx === 0 ? GOLD_BRIGHT : LINE
    ctx.stroke()

    const mk = markByNum.get(row.number)
    ctx.fillStyle = GOLD_BRIGHT
    ctx.font = `800 26px ${FONT}`
    ctx.fillText(`${row.finish}着`, 108, y + (variant === "square" ? 22 : 30))
    if (mk) {
      ctx.fillStyle = "#86EFAC"
      ctx.font = `800 26px ${FONT}`
      ctx.fillText(mk, 180, y + (variant === "square" ? 22 : 30))
    }
    ctx.fillStyle = IVORY
    ctx.font = `800 30px ${FONT}`
    ctx.fillText(cut(ctx, `${row.number}番  ${row.name}`, 480), 226, y + (variant === "square" ? 20 : 28))

    ctx.fillStyle = MUTED
    ctx.font = `600 20px ${FONT}`
    const popStr = row.popularity ? `${row.popularity}人気` : ""
    const oddsStr = row.winOdds ? `${row.winOdds.toFixed(1)}倍` : ""
    const info = [popStr, oddsStr].filter(Boolean).join(" ／ ")
    ctx.textAlign = "right"
    ctx.fillText(info, W - 108, y + (variant === "square" ? 25 : 33))
    ctx.textAlign = "left"
  })

  // 確定払戻金パネル
  const payY = orderY + orderH + 24
  const payH = H - payY - 88
  ctx.fillStyle = PANEL
  roundRect(ctx, 60, payY, W - 120, payH, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText("確定払戻金（100円あたり）", 88, payY + 20)

  const lines = payoutLines(race)
  const pStep = Math.min(68, Math.floor((payH - 72) / Math.max(1, lines.length)))
  lines.forEach((item, idx) => {
    const y = payY + 62 + idx * pStep
    ctx.fillStyle = GREEN_DEEP
    roundRect(ctx, 84, y, W - 168, Math.max(46, pStep - 10), 10)
    ctx.fill()
    ctx.fillStyle = GOLD_BRIGHT
    ctx.font = `700 20px ${FONT}`
    ctx.fillText(item.kind, 108, y + 13)
    ctx.fillStyle = IVORY
    ctx.font = `700 21px ${FONT}`
    ctx.fillText(cut(ctx, item.text, W - 310), 200, y + 12)
  })

  // フッター
  ctx.fillStyle = GOLD
  ctx.font = `600 18px ${FONT}`
  ctx.textAlign = "center"
  ctx.fillText(resultFooter(), W / 2, H - 56)
  ctx.textAlign = "left"
}

export function renderGradedResultXDataUrl(input: GradedResultCardInput): string {
  const canvas = document.createElement("canvas")
  drawGradedResultX(canvas, input)
  return canvas.toDataURL("image/png")
}

export function renderChunichiResultXDataUrl(): string {
  const canvas = document.createElement("canvas")
  drawChunichiX(canvas)
  return canvas.toDataURL("image/png")
}

export function downloadGradedResultX(input: GradedResultCardInput) {
  const canvas = document.createElement("canvas")
  drawGradedResultX(canvas, input)
  const slug = input.race.meetingDate || "graded"
  downloadCanvas(canvas, `graded-result-${slug}-${input.race.raceNo}r-x-portrait.png`)
}

export function downloadGradedResultInstagram(
  input: GradedResultCardInput,
  variant: "portrait" | "square" = "portrait"
) {
  const canvas = document.createElement("canvas")
  if (variant === "portrait") {
    drawGradedResultX(canvas, input)
  } else {
    drawGradedResultInstagram(canvas, input, variant)
  }
  const slug = input.race.meetingDate || "graded"
  downloadCanvas(canvas, `graded-result-${slug}-${input.race.raceNo}r-ig-${variant}.png`)
}
