import type { PlanRoiRace, StatTicketKind } from "@/lib/stat-plan"

export type GradedRoiMarkItem = {
  mark: "◎" | "○" | "▲" | "☆" | "△"
  number: number
  name: string
  finish: number | null
}

export type GradedRoiTop3Item = {
  finish: number
  number: number
  name: string
  mark: string | null
}

export type GradedRoiRaceDetail = {
  raceId: string
  date: string
  venue: string
  raceNo: number
  raceName: string
  marks: GradedRoiMarkItem[]
  top3: GradedRoiTop3Item[]
  byKind: Partial<Record<StatTicketKind, { stake: number; returned: number }>>
}

export type GradedKindSummary = {
  kind: StatTicketKind
  races: number
  hits: number
  stake: number
  returned: number
  roi: number
}

export type GradedRoiReportSummary = {
  periodLabel: string
  latestDate: string
  raceCount: number
  totalStake: number
  totalReturned: number
  totalRoi: number
  byKind: GradedKindSummary[]
  details: GradedRoiRaceDetail[]
}

const GRADED_KINDS: StatTicketKind[] = ["単勝", "複勝", "馬連", "馬単", "3連複", "3連単"]
const SITE_URL = "https://suitei-keiba.jp"
const SITE_HOST = "suitei-keiba.jp"
const BRAND_NAME = "翠蹄 -SUITEI TURF LAB-"

const IG_WIDTH = 1080
const IG_HEIGHT = 1350
const X_WIDTH = 1200
const X_HEIGHT = 675

const GREEN = "#14382f"
const GREEN_DEEP = "#102820"
const PANEL = "#1b4332"
const GOLD = "#c6a15a"
const GOLD_BRIGHT = "#e4c56a"
const IVORY = "#f6f3ea"
const MUTED = "rgba(246,243,234,0.75)"
const LINE = "rgba(198,161,90,0.45)"
const FONT = '"Yu Gothic", "Yu Gothic UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif'

function inPeriod(date: string, year: string, month: number): boolean {
  if (year !== "all" && date.slice(0, 4) !== year) return false
  if (month !== 0 && Number(date.slice(5, 7)) !== month) return false
  return true
}

function formatDateJa(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!m) return isoDate
  return `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日`
}

function formatYen(value: number): string {
  return `${Math.round(value).toLocaleString("ja-JP")}円`
}

function formatFinish(finish: number | null): string {
  return typeof finish === "number" && finish > 0 ? `${finish}着` : "－"
}

/** 重賞専用（category === "graded"）のレースのみから結果報告用サマリーを組み立てる。 */
export function buildGradedRoiReportSummary(input: {
  planRaces: PlanRoiRace[]
  gradedDetails: GradedRoiRaceDetail[]
  year: string
  month: number
  periodLabel: string
}): GradedRoiReportSummary | null {
  const gradedRaces = input.planRaces.filter(
    (race) => race.category === "graded" && inPeriod(race.date, input.year, input.month)
  )
  if (gradedRaces.length === 0) return null

  const byKind: GradedKindSummary[] = GRADED_KINDS.map((kind) => {
    let races = 0
    let hits = 0
    let stake = 0
    let returned = 0
    for (const race of gradedRaces) {
      const cell = race.byKind[kind]
      if (!cell || cell.stake <= 0) continue
      races += 1
      stake += cell.stake
      returned += cell.returned
      if (cell.returned > 0) hits += 1
    }
    return {
      kind,
      races,
      hits,
      stake,
      returned,
      roi: stake > 0 ? (returned / stake) * 100 : 0,
    }
  })

  const totalStake = byKind.reduce((sum, item) => sum + item.stake, 0)
  const totalReturned = byKind.reduce((sum, item) => sum + item.returned, 0)
  const totalRoi = totalStake > 0 ? (totalReturned / totalStake) * 100 : 0

  const details = input.gradedDetails
    .filter((item) => inPeriod(item.date, input.year, input.month))
    .sort((a, b) => b.date.localeCompare(a.date) || a.venue.localeCompare(b.venue) || a.raceNo - b.raceNo)

  const latestDate =
    details[0]?.date ??
    gradedRaces
      .map((r) => r.date)
      .sort()
      .at(-1) ??
    ""

  return {
    periodLabel: input.periodLabel,
    latestDate,
    raceCount: gradedRaces.length,
    totalStake,
    totalReturned,
    totalRoi,
    byKind,
    details,
  }
}

function summarizeRaceMarksLine(detail: GradedRoiRaceDetail): string {
  return detail.marks
    .slice(0, 5)
    .map((m) => `${m.mark}${m.number}${m.name}(${formatFinish(m.finish)})`)
    .join(" ")
}

function summarizeRaceTop3Line(detail: GradedRoiRaceDetail): string {
  if (detail.top3.length === 0) return ""
  return detail.top3
    .slice(0, 3)
    .map((row) => `${row.finish}着${row.mark ?? ""}${row.number}番${row.name}`)
    .join(" ／ ")
}

/** Instagram投稿用キャプション（絵文字なし・指定記号のみ）。 */
export function buildGradedRoiInstagramCaption(summary: GradedRoiReportSummary): string {
  const headerDate = summary.latestDate ? formatDateJa(summary.latestDate) : summary.periodLabel
  const lines: string[] = [
    `【重賞専用 結果報告】${summary.periodLabel}（最新：${headerDate}）`,
    `対象重賞：${summary.raceCount}レース ／ 合計投資 ${formatYen(summary.totalStake)} → 払戻 ${formatYen(summary.totalReturned)}（回収率 ${summary.totalRoi.toFixed(1)}%）`,
  ]

  if (summary.details.length > 0) {
    lines.push("")
    lines.push("【対象重賞レース・AI印と確定着順】")
    for (const detail of summary.details.slice(0, 4)) {
      lines.push(`・${formatDateJa(detail.date)} ${detail.venue}${detail.raceNo}R ${detail.raceName}`)
      if (detail.marks.length > 0) {
        lines.push(`  印：${summarizeRaceMarksLine(detail)}`)
      }
      const top3Line = summarizeRaceTop3Line(detail)
      if (top3Line) {
        lines.push(`  着順：${top3Line}`)
      }
    }
  }

  lines.push("")
  lines.push("【重賞専用 券種別成績（1点100円）】")
  for (const item of summary.byKind) {
    if (item.stake <= 0) continue
    lines.push(
      `・${item.kind}：投資 ${formatYen(item.stake)} → 払戻 ${formatYen(item.returned)}（回収率 ${item.roi.toFixed(1)}%）`
    )
  }

  lines.push("")
  lines.push(`▼ 全頭AIスコア・確定払戻データはこちら（${BRAND_NAME}）`)
  lines.push(SITE_URL)
  lines.push("#翠蹄 #競馬AI #中央競馬 #重賞予想 #競馬データ")
  return lines.join("\n")
}

/** X（旧Twitter）投稿用テキスト（絵文字なし・140文字／280文字制限内に自動整形）。 */
export function buildGradedRoiXText(summary: GradedRoiReportSummary): string {
  const tags = "#翠蹄 #競馬AI #重賞"
  const bestKind = [...summary.byKind]
    .filter((k) => k.stake > 0)
    .sort((a, b) => b.roi - a.roi || b.returned - a.returned)[0]

  const latest = summary.details[0]
  const raceNames = summary.details
    .slice(0, 2)
    .map((d) => d.raceName)
    .filter(Boolean)
    .join("・")

  const head = raceNames
    ? `【重賞結果】${raceNames}（${summary.raceCount}R）`
    : `【重賞専用 結果報告】${summary.periodLabel}（${summary.raceCount}R）`

  const markCompact = latest
    ? latest.marks
        .slice(0, 3)
        .map((m) => `${m.mark}${m.number}(${formatFinish(m.finish)})`)
        .join(" ")
    : ""

  const statLine =
    bestKind && bestKind.returned > 0
      ? `総投資${formatYen(summary.totalStake)}→払戻${formatYen(summary.totalReturned)}(回収${summary.totalRoi.toFixed(1)}%)／${bestKind.kind}${bestKind.roi.toFixed(1)}%`
      : `総投資${formatYen(summary.totalStake)}→払戻${formatYen(summary.totalReturned)}(回収${summary.totalRoi.toFixed(1)}%)`

  const fullCandidates = [
    [head, markCompact ? `印：${markCompact}` : "", statLine, `${SITE_URL} ${tags}`].filter(Boolean).join("\n"),
    [head, statLine, `${SITE_URL} ${tags}`].filter(Boolean).join("\n"),
    [`【重賞結果】${summary.periodLabel} ${summary.raceCount}R`, statLine, `${SITE_URL} #翠蹄`].join("\n"),
  ]

  // 日本語140文字相当の目安（URLは23文字扱い）に収まる最短構成を選択
  const weightedLen = (text: string) => text.replace(SITE_URL, "x".repeat(23)).length
  for (const candidate of fullCandidates) {
    if (weightedLen(candidate) <= 140) return candidate
  }
  const fallback = fullCandidates[fullCandidates.length - 1]!
  return fallback.length <= 240 ? fallback : fallback.slice(0, 240)
}

export function buildGradedRoiXIntentUrl(summary: GradedRoiReportSummary): string {
  const text = buildGradedRoiXText(summary)
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`
}

function cut(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let next = text
  while (next.length > 1 && ctx.measureText(`${next}…`).width > max) {
    next = next.slice(0, -1)
  }
  return `${next}…`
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
  ctx.strokeRect(24, 24, width - 48, height - 48)
}

function drawKpiBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  highlight: boolean
) {
  ctx.fillStyle = "rgba(198,161,90,0.12)"
  roundRect(ctx, x, y, w, h, 14)
  ctx.fill()
  ctx.strokeStyle = highlight ? GOLD_BRIGHT : LINE
  ctx.lineWidth = highlight ? 2 : 1.5
  ctx.stroke()
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `600 20px ${FONT}`
  ctx.fillText(label, x + w / 2, y + 28)
  ctx.fillStyle = highlight ? GOLD_BRIGHT : IVORY
  ctx.font = `700 34px ${FONT}`
  ctx.fillText(cut(ctx, value, w - 20), x + w / 2, y + h - 34)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
}

/** Instagram 縦長（1080x1350）重賞専用結果報告画像を描画する。 */
function drawGradedRoiInstagramCanvas(canvas: HTMLCanvasElement, summary: GradedRoiReportSummary) {
  canvas.width = IG_WIDTH
  canvas.height = IG_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  paintBackdrop(ctx, IG_WIDTH, IG_HEIGHT)
  ctx.textBaseline = "top"

  // ヘッダー
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText(BRAND_NAME, 56, 48)

  ctx.fillStyle = IVORY
  ctx.font = `800 44px ${FONT}`
  ctx.fillText("重賞専用 結果報告レポート", 56, 84)

  const dateInfo = summary.latestDate
    ? `${summary.periodLabel} ／ 対象 ${summary.raceCount}レース ／ 最新 ${formatDateJa(summary.latestDate)}`
    : `${summary.periodLabel} ／ 対象 ${summary.raceCount}レース`
  ctx.fillStyle = GOLD
  ctx.font = `600 24px ${FONT}`
  ctx.fillText(cut(ctx, dateInfo, IG_WIDTH - 112), 56, 144)

  // KPI 3枠
  const kpiY = 192
  const kpiH = 104
  const kpiGap = 16
  const kpiW = (IG_WIDTH - 112 - kpiGap * 2) / 3
  drawKpiBox(ctx, 56, kpiY, kpiW, kpiH, "総投資額", formatYen(summary.totalStake), false)
  drawKpiBox(ctx, 56 + kpiW + kpiGap, kpiY, kpiW, kpiH, "総払戻金", formatYen(summary.totalReturned), summary.totalReturned > 0)
  drawKpiBox(
    ctx,
    56 + (kpiW + kpiGap) * 2,
    kpiY,
    kpiW,
    kpiH,
    "重賞合計回収率",
    `${summary.totalRoi.toFixed(1)}%`,
    summary.totalRoi >= 100
  )

  // 対象重賞レース（AI印 ◎○▲☆△・確定着順）
  const raceSectionY = 318
  const visibleDetails = summary.details.slice(0, 2)
  const raceCardH = visibleDetails.length >= 2 ? 170 : 210
  const raceSectionH =
    visibleDetails.length > 0 ? 54 + visibleDetails.length * (raceCardH + 14) : 110

  ctx.fillStyle = PANEL
  roundRect(ctx, 56, raceSectionY, IG_WIDTH - 112, raceSectionH, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText("対象重賞レース（AI印 ◎○▲☆△・確定着順）", 80, raceSectionY + 16)

  if (visibleDetails.length === 0) {
    ctx.fillStyle = MUTED
    ctx.font = `600 20px ${FONT}`
    ctx.fillText("対象期間の重賞レース集計結果を表示しています。", 80, raceSectionY + 58)
  } else {
    visibleDetails.forEach((detail, idx) => {
      const cardY = raceSectionY + 50 + idx * (raceCardH + 14)
      ctx.fillStyle = GREEN_DEEP
      roundRect(ctx, 76, cardY, IG_WIDTH - 152, raceCardH, 14)
      ctx.fill()
      ctx.strokeStyle = LINE
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.fillStyle = GOLD_BRIGHT
      ctx.font = `700 23px ${FONT}`
      const title = `${formatDateJa(detail.date)} ${detail.venue}${detail.raceNo}R ${detail.raceName}`
      ctx.fillText(cut(ctx, title, IG_WIDTH - 196), 96, cardY + 14)

      // 印 5頭（2行に整形）
      const row1 = detail.marks.slice(0, 3)
      const row2 = detail.marks.slice(3, 5)
      const drawMarkRow = (items: GradedRoiMarkItem[], yPos: number) => {
        const colW = (IG_WIDTH - 196) / 3
        items.forEach((item, colIdx) => {
          const xPos = 96 + colIdx * colW
          const hit = item.finish !== null && item.finish <= 3
          ctx.fillStyle = hit ? GOLD_BRIGHT : IVORY
          ctx.font = `700 20px ${FONT}`
          const label = `${item.mark}${item.number} ${item.name} (${formatFinish(item.finish)})`
          ctx.fillText(cut(ctx, label, colW - 12), xPos, yPos)
        })
      }
      drawMarkRow(row1, cardY + 54)
      if (row2.length > 0) drawMarkRow(row2, cardY + 90)

      // 確定1〜3着
      const top3Text = summarizeRaceTop3Line(detail)
      if (top3Text) {
        ctx.fillStyle = MUTED
        ctx.font = `600 18px ${FONT}`
        ctx.fillText(cut(ctx, `確定着順：${top3Text}`, IG_WIDTH - 196), 96, cardY + raceCardH - 36)
      }
    })
  }

  // 券種別 投資額／払戻金／回収率テーブル
  const tableY = raceSectionY + raceSectionH + 22
  const tableH = Math.max(410, IG_HEIGHT - tableY - 96)
  ctx.fillStyle = PANEL
  roundRect(ctx, 56, tableY, IG_WIDTH - 112, tableH, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText("重賞専用 券種別 投資額／払戻金／回収率（1点100円）", 80, tableY + 18)

  const colHeaderY = tableY + 56
  ctx.fillStyle = GOLD
  ctx.font = `600 19px ${FONT}`
  ctx.fillText("券種", 86, colHeaderY)
  ctx.textAlign = "right"
  ctx.fillText("対象", 420, colHeaderY)
  ctx.fillText("総投資額", 610, colHeaderY)
  ctx.fillText("総払戻金", 800, colHeaderY)
  ctx.fillText("回収率", 994, colHeaderY)
  ctx.textAlign = "left"

  ctx.fillStyle = LINE
  ctx.fillRect(76, colHeaderY + 30, IG_WIDTH - 152, 1)

  const rowStartY = colHeaderY + 42
  const rowStep = Math.min(54, Math.floor((tableH - 110) / summary.byKind.length))
  summary.byKind.forEach((item, idx) => {
    const y = rowStartY + idx * rowStep
    ctx.fillStyle = idx % 2 === 0 ? "rgba(16,40,32,0.55)" : "rgba(16,40,32,0.28)"
    roundRect(ctx, 76, y, IG_WIDTH - 152, rowStep - 6, 10)
    ctx.fill()

    const midY = y + Math.floor((rowStep - 6) / 2)
    ctx.textBaseline = "middle"
    ctx.fillStyle = IVORY
    ctx.font = `700 22px ${FONT}`
    ctx.fillText(item.kind, 94, midY)

    ctx.textAlign = "right"
    ctx.fillStyle = MUTED
    ctx.font = `600 20px ${FONT}`
    ctx.fillText(`${item.races}R`, 420, midY)

    ctx.fillStyle = IVORY
    ctx.font = `600 21px ${FONT}`
    ctx.fillText(formatYen(item.stake), 610, midY)

    ctx.fillStyle = item.returned > 0 ? GOLD_BRIGHT : MUTED
    ctx.font = `700 22px ${FONT}`
    ctx.fillText(formatYen(item.returned), 800, midY)

    ctx.fillStyle = item.roi >= 100 ? GOLD_BRIGHT : IVORY
    ctx.font = `800 24px ${FONT}`
    ctx.fillText(`${item.roi.toFixed(1)}%`, 994, midY)
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
  })

  // フッター
  ctx.fillStyle = LINE
  ctx.fillRect(56, IG_HEIGHT - 78, IG_WIDTH - 112, 1)
  ctx.textAlign = "center"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 21px ${FONT}`
  ctx.fillText(`${BRAND_NAME} ／ ${SITE_HOST}`, IG_WIDTH / 2, IG_HEIGHT - 60)
  ctx.textAlign = "left"
}

/** X 横長（1200x675・16:9）重賞専用結果報告画像を描画する。 */
function drawGradedRoiXCanvas(canvas: HTMLCanvasElement, summary: GradedRoiReportSummary) {
  canvas.width = X_WIDTH
  canvas.height = X_HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  paintBackdrop(ctx, X_WIDTH, X_HEIGHT)
  ctx.textBaseline = "top"

  // ヘッダー
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 19px ${FONT}`
  ctx.fillText(`${BRAND_NAME} ／ 重賞専用 結果報告（${summary.periodLabel}）`, 52, 42)

  ctx.fillStyle = IVORY
  ctx.font = `800 34px ${FONT}`
  const headline = `重賞${summary.raceCount}レース 合計回収率 ${summary.totalRoi.toFixed(1)}%（${formatYen(summary.totalStake)} → ${formatYen(summary.totalReturned)}）`
  ctx.fillText(cut(ctx, headline, X_WIDTH - 104), 52, 74)

  // 左カラム：対象重賞レース・AI印・着順
  const bodyY = 132
  const bodyH = X_HEIGHT - bodyY - 76
  const leftW = 528
  const rightX = 52 + leftW + 20
  const rightW = X_WIDTH - rightX - 52

  ctx.fillStyle = PANEL
  roundRect(ctx, 52, bodyY, leftW, bodyH, 16)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 19px ${FONT}`
  ctx.fillText("対象重賞・AI印（◎○▲☆△）と確定着順", 72, bodyY + 16)

  const visibleDetails = summary.details.slice(0, 2)
  if (visibleDetails.length === 0) {
    ctx.fillStyle = MUTED
    ctx.font = `600 18px ${FONT}`
    ctx.fillText("重賞対象レースの確定集計を表示しています。", 72, bodyY + 58)
  } else {
    const cardH = visibleDetails.length === 1 ? bodyH - 68 : Math.floor((bodyH - 76) / 2)
    visibleDetails.forEach((detail, idx) => {
      const y = bodyY + 50 + idx * (cardH + 12)
      ctx.fillStyle = GREEN_DEEP
      roundRect(ctx, 68, y, leftW - 32, cardH, 12)
      ctx.fill()
      ctx.strokeStyle = LINE
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.fillStyle = GOLD_BRIGHT
      ctx.font = `700 20px ${FONT}`
      ctx.fillText(
        cut(ctx, `${detail.venue}${detail.raceNo}R ${detail.raceName}（${detail.date}）`, leftW - 56),
        82,
        y + 12
      )

      const marksTop = detail.marks.slice(0, 3).map((m) => `${m.mark}${m.number}${m.name}(${formatFinish(m.finish)})`).join(" ")
      const marksBottom = detail.marks.slice(3, 5).map((m) => `${m.mark}${m.number}${m.name}(${formatFinish(m.finish)})`).join(" ")
      ctx.fillStyle = IVORY
      ctx.font = `600 17px ${FONT}`
      ctx.fillText(cut(ctx, marksTop, leftW - 56), 82, y + 48)
      if (marksBottom) {
        ctx.fillText(cut(ctx, marksBottom, leftW - 56), 82, y + 78)
      }

      const top3Text = summarizeRaceTop3Line(detail)
      if (top3Text) {
        ctx.fillStyle = MUTED
        ctx.font = `600 16px ${FONT}`
        ctx.fillText(cut(ctx, `着順：${top3Text}`, leftW - 56), 82, y + cardH - 32)
      }
    })
  }

  // 右カラム：券種別 投資額／払戻金／回収率
  ctx.fillStyle = PANEL
  roundRect(ctx, rightX, bodyY, rightW, bodyH, 16)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 19px ${FONT}`
  ctx.fillText("重賞専用 券種別 投資額／払戻金／回収率", rightX + 20, bodyY + 16)

  const headerY = bodyY + 50
  ctx.fillStyle = GOLD
  ctx.font = `600 16px ${FONT}`
  ctx.fillText("券種", rightX + 24, headerY)
  ctx.textAlign = "right"
  ctx.fillText("投資額", rightX + 270, headerY)
  ctx.fillText("払戻金", rightX + 410, headerY)
  ctx.fillText("回収率", rightX + rightW - 22, headerY)
  ctx.textAlign = "left"

  ctx.fillStyle = LINE
  ctx.fillRect(rightX + 18, headerY + 24, rightW - 36, 1)

  const rowStep = Math.floor((bodyH - 92) / summary.byKind.length)
  summary.byKind.forEach((item, idx) => {
    const y = headerY + 34 + idx * rowStep
    ctx.fillStyle = idx % 2 === 0 ? "rgba(16,40,32,0.55)" : "rgba(16,40,32,0.28)"
    roundRect(ctx, rightX + 18, y, rightW - 36, rowStep - 6, 8)
    ctx.fill()

    const midY = y + Math.floor((rowStep - 6) / 2)
    ctx.textBaseline = "middle"
    ctx.fillStyle = IVORY
    ctx.font = `700 19px ${FONT}`
    ctx.fillText(item.kind, rightX + 28, midY)

    ctx.textAlign = "right"
    ctx.font = `600 18px ${FONT}`
    ctx.fillText(formatYen(item.stake), rightX + 270, midY)

    ctx.fillStyle = item.returned > 0 ? GOLD_BRIGHT : MUTED
    ctx.font = `700 19px ${FONT}`
    ctx.fillText(formatYen(item.returned), rightX + 410, midY)

    ctx.fillStyle = item.roi >= 100 ? GOLD_BRIGHT : IVORY
    ctx.font = `800 21px ${FONT}`
    ctx.fillText(`${item.roi.toFixed(1)}%`, rightX + rightW - 22, midY)
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
  })

  // フッター
  ctx.textAlign = "center"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 18px ${FONT}`
  ctx.fillText(`${BRAND_NAME} ／ ${SITE_HOST}`, X_WIDTH / 2, X_HEIGHT - 54)
  ctx.textAlign = "left"
}

function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(null)
        return
      }
      resolve(new File([blob], filename, { type: "image/png" }))
    }, "image/png")
  })
}

function triggerDownload(dataUrl: string, filename: string) {
  const link = document.createElement("a")
  link.href = dataUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

async function saveCanvasImage(canvas: HTMLCanvasElement, filename: string, title: string): Promise<"shared" | "downloaded"> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const file = await canvasToPngFile(canvas, filename)
    if (file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title })
        return "shared"
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return "shared"
        }
      }
    }
  }
  triggerDownload(canvas.toDataURL("image/png"), filename)
  return "downloaded"
}

export async function saveGradedRoiInstagramImage(summary: GradedRoiReportSummary): Promise<"shared" | "downloaded"> {
  const canvas = document.createElement("canvas")
  drawGradedRoiInstagramCanvas(canvas, summary)
  const slug = summary.latestDate || "graded"
  return saveCanvasImage(canvas, `suitei-graded-roi-${slug}-ig.png`, `${BRAND_NAME} 重賞専用結果報告`)
}

export async function saveGradedRoiXImage(summary: GradedRoiReportSummary): Promise<"shared" | "downloaded"> {
  const canvas = document.createElement("canvas")
  drawGradedRoiXCanvas(canvas, summary)
  const slug = summary.latestDate || "graded"
  return saveCanvasImage(canvas, `suitei-graded-roi-${slug}-x.png`, `${BRAND_NAME} 重賞専用結果報告`)
}
