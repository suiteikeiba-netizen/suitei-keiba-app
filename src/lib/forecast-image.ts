import type { RaceForecast } from "@/lib/forecast"

const WIDTH = 1080
const HEIGHT = 1420
const GREEN = "#14382f"
const GOLD = "#e4c56a"
const WHITE = "#f6f3ea"
const MUTED = "rgba(246,243,234,0.78)"
const HOT = "#7dcea0"
const FONT = '"Yu Gothic", "Yu Gothic UI", "Hiragino Sans", Meiryo, sans-serif'

export type ForecastCardInput = {
  dateLabel: string
  venue: string
  raceNo: number
  raceName: string
  level: string
  forecast: RaceForecast
  fileDate: string
}

function drawBubbleHeading(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.fillStyle = GOLD
  ctx.font = `700 26px ${FONT}`
  ctx.fillText(text, x, y)
  const lineY = y + 30
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x, lineY)
  ctx.lineTo(WIDTH - 64, lineY)
  ctx.stroke()
  const tip = x + 16
  ctx.fillStyle = GOLD
  ctx.beginPath()
  ctx.moveTo(tip - 5, lineY)
  ctx.lineTo(tip + 5, lineY)
  ctx.lineTo(tip, lineY + 6)
  ctx.closePath()
  ctx.fill()
  return lineY + 12
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const lines: string[] = []
  let line = ""
  let used = 0
  for (const char of text) {
    const trial = line + char
    if (line && ctx.measureText(trial).width > maxWidth) {
      lines.push(line)
      line = char
      if (lines.length === maxLines) break
    } else {
      line = trial
    }
  }
  if (lines.length < maxLines && line) lines.push(line)
  const consumed = lines.join("").length
  if (consumed < text.length && lines.length > 0) {
    let last = lines[lines.length - 1]
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1)
    lines[lines.length - 1] = `${last}…`
  }
  return lines
}

export function drawForecastCard(canvas: HTMLCanvasElement, input: ForecastCardInput) {
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.fillStyle = GREEN
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  ctx.fillStyle = GOLD
  ctx.fillRect(0, 0, WIDTH, 12)
  ctx.fillRect(0, HEIGHT - 12, WIDTH, 12)
  ctx.textBaseline = "top"

  ctx.fillStyle = GOLD
  ctx.font = `600 26px ${FONT}`
  ctx.fillText("SUITEI TURF LAB", 64, 40)
  ctx.fillStyle = WHITE
  ctx.font = `700 40px ${FONT}`
  ctx.fillText("AIデータ予想・券種別回収率レポート", 64, 78)
  ctx.fillStyle = GOLD
  ctx.font = `600 28px ${FONT}`
  ctx.fillText(`${input.dateLabel}  ${input.venue}  ${input.raceNo}R`, 64, 136)
  ctx.fillStyle = WHITE
  ctx.font = `700 36px ${FONT}`
  ctx.fillText(input.raceName, 64, 178)

  const badge = input.forecast.strategy
    ? `波乱度：${input.level} / ${input.forecast.strategy.label}`
    : `波乱度：${input.level}`
  ctx.font = `700 24px ${FONT}`
  const badgeWidth = ctx.measureText(badge).width + 36
  ctx.fillStyle = GOLD
  ctx.beginPath()
  ctx.roundRect(64, 230, badgeWidth, 42, 21)
  ctx.fill()
  ctx.fillStyle = "#14382f"
  ctx.fillText(badge, 82, 240)

  let y = 300
  y = drawBubbleHeading(ctx, "推奨印", 64, y)
  for (const mark of input.forecast.marks) {
    ctx.fillStyle = GOLD
    ctx.font = `700 30px ${FONT}`
    ctx.fillText(mark.mark, 64, y)
    ctx.fillStyle = WHITE
    ctx.font = `700 28px ${FONT}`
    ctx.fillText(
      mark.number >= 1 && mark.number <= 18 ? `${mark.number}番  ${mark.name}` : `未定 ${mark.name}`,
      118,
      y
    )
    ctx.textAlign = "right"
    ctx.fillText(String(mark.score), WIDTH - 64, y)
    ctx.textAlign = "left"
    ctx.fillStyle = MUTED
    ctx.font = `500 22px ${FONT}`
    y += 36
    const reason = wrap(ctx, mark.reason, WIDTH - 182, 1)[0] ?? ""
    ctx.fillText(reason, 118, y)
    y += 26
  }

  y += 8
  y = drawBubbleHeading(ctx, "データ分析見解", 64, y)
  ctx.fillStyle = WHITE
  ctx.font = `500 24px ${FONT}`
  for (const line of wrap(ctx, input.forecast.commentary, WIDTH - 128, 3)) {
    ctx.fillText(line, 64, y)
    y += 34
  }

  y += 12
  y = drawBubbleHeading(ctx, "券種別 期待回収率", 64, y)
  const scale = Math.max(130, ...input.forecast.tickets.map((ticket) => ticket.roi), 100)
  const barX = 210
  const barW = 680
  for (const ticket of input.forecast.tickets) {
    const hot = ticket.roi > 100
    ctx.fillStyle = hot ? HOT : WHITE
    ctx.font = `600 22px ${FONT}`
    ctx.fillText(ticket.name, 64, y)
    ctx.fillStyle = "rgba(246,243,234,0.16)"
    ctx.beginPath()
    ctx.roundRect(barX, y + 4, barW, 18, 9)
    ctx.fill()
    ctx.fillStyle = hot ? HOT : "rgba(246,243,234,0.38)"
    ctx.beginPath()
    ctx.roundRect(barX, y + 4, Math.max(8, (ticket.roi / scale) * barW), 18, 9)
    ctx.fill()
    const lineX = barX + (100 / scale) * barW
    ctx.fillStyle = GOLD
    ctx.fillRect(lineX, y, 2, 26)
    ctx.textAlign = "right"
    ctx.fillStyle = hot ? HOT : WHITE
    ctx.font = `700 22px ${FONT}`
    ctx.fillText(`${ticket.roi.toFixed(1)}%`, WIDTH - 64, y)
    ctx.textAlign = "left"
    y += 36
  }

  y += 8
  const planLabel = "おすすめ買い目プラン"
  ctx.font = `700 22px ${FONT}`
  const planLabelWidth = ctx.measureText(planLabel).width + 28
  ctx.fillStyle = "rgba(246,243,234,0.1)"
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(64, y + 16, WIDTH - 128, 150, 16)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = GOLD
  ctx.beginPath()
  ctx.roundRect(84, y, planLabelWidth, 34, 8)
  ctx.fill()
  ctx.fillStyle = "#14382f"
  ctx.fillText(planLabel, 98, y + 6)
  ctx.fillStyle = GOLD
  ctx.font = `600 20px ${FONT}`
  ctx.fillText("AI推奨買い目プラン", 88, y + 52)
  ctx.fillStyle = WHITE
  ctx.font = `500 18px ${FONT}`
  const planLines = input.forecast.plan
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 5)
  let planY = y + 78
  for (const line of planLines) {
    ctx.fillText(wrap(ctx, line, WIDTH - 176, 1)[0] ?? "", 88, planY)
    planY += 20
  }

  ctx.fillStyle = "rgba(228,197,106,0.45)"
  ctx.fillRect(64, 1318, WIDTH - 128, 2)
  ctx.textAlign = "center"
  ctx.fillStyle = WHITE
  ctx.font = `500 22px ${FONT}`
  ctx.fillText("全頭スコア・重賞掲示板は「翠蹄」で無料公開中", WIDTH / 2, 1338)
  ctx.fillStyle = GOLD
  ctx.font = `600 24px ${FONT}`
  ctx.fillText("suitei-keiba-app.vercel.app", WIDTH / 2, 1370)
  ctx.textAlign = "left"
}

export function downloadForecastCard(input: ForecastCardInput) {
  const canvas = document.createElement("canvas")
  drawForecastCard(canvas, input)
  const safeVenue = input.venue.replace(/[^\w\u3040-\u30ff\u4e00-\u9faf-]+/g, "")
  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `forecast-report-${input.fileDate || "card"}-${safeVenue}-${input.raceNo}.png`
    link.click()
    URL.revokeObjectURL(url)
  }, "image/png")
}
