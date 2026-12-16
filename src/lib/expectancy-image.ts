import type { ExpectancyPick } from "@/lib/expectancy"
import { siteHostLabel } from "@/lib/share"

const WIDTH = 1080
const HEIGHT = 1350
const GREEN = "#14382f"
const INK = "#102820"
const GOLD = "#e4c56a"
const WHITE = "#f6f3ea"
const MUTED = "rgba(246,243,234,0.78)"
const FONT = '"Yu Gothic", "Yu Gothic UI", "Hiragino Sans", Meiryo, sans-serif'

function cut(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text
  let next = text
  while (next.length > 1 && ctx.measureText(`${next}…`).width > max) next = next.slice(0, -1)
  return `${next}…`
}

export function drawExpectancyCard(
  canvas: HTMLCanvasElement,
  input: { dateLabel: string; picks: ExpectancyPick[] }
) {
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
  ctx.font = `600 30px ${FONT}`
  ctx.fillText("HIGH EXPECTANCY 10", 72, 56)
  ctx.fillStyle = WHITE
  ctx.font = `700 52px ${FONT}`
  ctx.fillText("本日の高期待値・注目馬10選", 72, 104)
  ctx.fillStyle = GOLD
  ctx.font = `600 32px ${FONT}`
  ctx.fillText(input.dateLabel, 72, 176)
  ctx.fillStyle = "rgba(228,197,106,0.45)"
  ctx.fillRect(72, 232, WIDTH - 144, 2)

  const rowTop = 264
  const rowHeight = 96
  input.picks.slice(0, 10).forEach((pick, index) => {
    const y = rowTop + index * rowHeight
    ctx.fillStyle = GOLD
    ctx.beginPath()
    ctx.arc(108, y + 36, 26, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = INK
    ctx.font = `700 26px ${FONT}`
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(String(pick.place), 108, y + 37)
    ctx.textAlign = "left"
    ctx.textBaseline = "top"

    ctx.fillStyle = GOLD
    ctx.font = `600 24px ${FONT}`
    ctx.fillText(`${pick.venue}${pick.raceNo}R`, 156, y + 6)
    ctx.fillStyle = WHITE
    ctx.font = `700 32px ${FONT}`
    const name = cut(ctx, pick.number >= 1 && pick.number <= 18 ? `${pick.number}番  ${pick.name}` : `未定 ${pick.name}`, 620)
    ctx.fillText(name, 156, y + 34)
    ctx.fillStyle = MUTED
    ctx.font = `500 22px ${FONT}`
    ctx.fillText(cut(ctx, pick.reasons, 760), 156, y + 72)

    ctx.textAlign = "right"
    ctx.fillStyle = GOLD
    ctx.font = `700 28px ${FONT}`
    ctx.fillText(pick.rank, WIDTH - 72, y + 8)
    ctx.fillStyle = WHITE
    ctx.font = `700 34px ${FONT}`
    ctx.fillText(String(pick.score), WIDTH - 72, y + 40)
    ctx.textAlign = "left"
  })

  ctx.fillStyle = "rgba(228,197,106,0.45)"
  ctx.fillRect(72, 1236, WIDTH - 144, 2)
  ctx.fillStyle = GOLD
  ctx.font = `600 26px ${FONT}`
  ctx.textAlign = "center"
  ctx.fillText(siteHostLabel(), WIDTH / 2, 1264)
  ctx.textAlign = "left"
}

export function downloadExpectancyCard(input: { dateLabel: string; picks: ExpectancyPick[]; fileDate: string }) {
  const canvas = document.createElement("canvas")
  drawExpectancyCard(canvas, input)
  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `high-expectancy-${input.fileDate || "card"}.png`
    link.click()
    URL.revokeObjectURL(url)
  }, "image/png")
}
