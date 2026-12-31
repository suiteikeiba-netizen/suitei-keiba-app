import { siteHostLabel } from "@/lib/share"
import { settleStatPlan, type StatPlanView, type StatTicket } from "@/lib/stat-plan"
import type { ConfirmedPayout, UpcomingRace } from "@/lib/upcoming"

export const BATTLE_CARD_WIDTH = 1080
export const BATTLE_CARD_HEIGHT = 1350

const GREEN = "#0A2218"
const GREEN_DEEP = "#080C0A"
const PANEL = "#14382f"
const GOLD = "#D4AF37"
const GOLD_BRIGHT = "#e4c56a"
const IVORY = "#f6f3ea"
const MUTED = "rgba(246,243,234,0.72)"
const LINE = "rgba(212,175,55,0.45)"
const FONT = '"Yu Gothic", "Yu Gothic UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif'

const DEFAULT_INITIAL_BANKROLL = 10_000

export type BattleEntryCardInput = {
  race: UpcomingRace
  chaosLevel: string
  tickets: StatTicket[]
  unitYen: number
  pointCount: number
  totalYen: number
}

export type BattleResultCardInput = {
  race: UpcomingRace
  chaosLevel: string
  stake: number
  payout: number
  initialBankroll?: number
}

function cut(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text
  let next = text
  while (next.length > 1 && ctx.measureText(`${next}…`).width > max) next = next.slice(0, -1)
  return `${next}…`
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const lines: string[] = []
  let current = ""
  for (const ch of text) {
    const next = current + ch
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current)
      current = ch
      if (lines.length >= maxLines) break
    } else {
      current = next
    }
  }
  if (current && lines.length < maxLines) lines.push(current)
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
  const top = { r: 10, g: 34, b: 24 }
  const bottom = { r: 8, g: 12, b: 10 }
  for (let y = 0; y < height; y += 1) {
    const t = y / Math.max(height - 1, 1)
    const r = Math.round(top.r + (bottom.r - top.r) * t)
    const g = Math.round(top.g + (bottom.g - top.g) * t)
    const b = Math.round(top.b + (bottom.b - top.b) * t)
    ctx.fillStyle = `rgb(${r},${g},${b})`
    ctx.fillRect(0, y, width, 1)
  }
  ctx.fillStyle = GOLD
  ctx.fillRect(0, 0, width, 6)
  ctx.fillRect(0, height - 6, width, 6)
  ctx.strokeStyle = LINE
  ctx.lineWidth = 2
  ctx.strokeRect(28, 28, width - 56, height - 56)
}

function drawLogo(ctx: CanvasRenderingContext2D, width: number, y: number) {
  const host = siteHostLabel()
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText("翠蹄 -SUITEI TURF LAB-", width / 2, y)
  if (host) {
    ctx.fillStyle = MUTED
    ctx.font = `600 18px ${FONT}`
    ctx.fillText(host, width / 2, y + 28)
  }
  ctx.textAlign = "left"
}

function ticketLine(ticket: StatTicket, unitYen: number) {
  if (ticket.text?.trim()) return `${ticket.text}  各${unitYen}円`
  const nums = ticket.horses.filter((n) => n > 0).join("-")
  return `${ticket.kind} ${nums}  各${unitYen}円`
}

function drawBattleEntry(canvas: HTMLCanvasElement, input: BattleEntryCardInput) {
  const W = BATTLE_CARD_WIDTH
  const H = BATTLE_CARD_HEIGHT
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  paintBackdrop(ctx, W, H)
  ctx.textBaseline = "top"

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `600 24px ${FONT}`
  ctx.fillText("SUITEI TURF LAB // 発走10分前ロック確定", 56, 52)

  const title = `【勝負レース確定】${input.race.venue}${input.race.raceNo}R ${input.race.raceName}`
  ctx.fillStyle = IVORY
  ctx.font = `700 40px ${FONT}`
  let y = 96
  for (const line of wrapText(ctx, title, W - 112, 3)) {
    ctx.fillText(line, 56, y)
    y += 46
  }

  ctx.fillStyle = MUTED
  ctx.font = `600 26px ${FONT}`
  ctx.fillText(`波乱度：${input.chaosLevel} ／ 1点${input.unitYen}円均等`, 56, y + 8)
  y += 52

  const boxTop = y + 12
  const boxBottom = H - 220
  ctx.fillStyle = PANEL
  roundRect(ctx, 56, boxTop, W - 112, boxBottom - boxTop, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 2
  ctx.stroke()

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 22px ${FONT}`
  ctx.fillText("買い目一覧（券種・馬番）", 78, boxTop + 18)

  let rowY = boxTop + 58
  const maxRows = 14
  const tickets = input.tickets.slice(0, maxRows)
  tickets.forEach((ticket, idx) => {
    if (idx % 2 === 0) {
      ctx.fillStyle = "rgba(8,12,10,0.35)"
      ctx.fillRect(68, rowY - 4, W - 136, 40)
    }
    ctx.fillStyle = IVORY
    ctx.font = `600 30px ${FONT}`
    ctx.fillText(cut(ctx, ticketLine(ticket, input.unitYen), W - 160), 78, rowY)
    rowY += 44
  })
  if (input.tickets.length > maxRows) {
    ctx.fillStyle = MUTED
    ctx.font = `600 24px ${FONT}`
    ctx.fillText(`ほか ${input.tickets.length - maxRows} 点（サイトで全件確認）`, 78, rowY + 4)
  }

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 28px ${FONT}`
  ctx.textAlign = "center"
  ctx.fillText(
    `合計：${input.pointCount}点 ／ 投資額：${input.totalYen.toLocaleString("ja-JP")}円`,
    W / 2,
    H - 168
  )
  ctx.fillStyle = MUTED
  ctx.font = `600 22px ${FONT}`
  ctx.fillText("印と期待値根拠はサイト公開中", W / 2, H - 128)
  ctx.textAlign = "left"
  drawLogo(ctx, W, H - 88)
}

function drawBattleResult(canvas: HTMLCanvasElement, input: BattleResultCardInput) {
  const W = BATTLE_CARD_WIDTH
  const H = BATTLE_CARD_HEIGHT
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext("2d")
  if (!ctx) return

  const initial = input.initialBankroll ?? DEFAULT_INITIAL_BANKROLL
  const current = initial - input.stake + input.payout
  const pnl = input.payout - input.stake
  const isHit = input.payout > input.stake

  paintBackdrop(ctx, W, H)
  ctx.textBaseline = "top"

  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `600 24px ${FONT}`
  ctx.fillText("SUITEI TURF LAB // 確定結果レポート", 56, 52)

  const title = `【勝負レース結果】${input.race.venue}${input.race.raceNo}R ${input.race.raceName}`
  ctx.fillStyle = IVORY
  ctx.font = `700 38px ${FONT}`
  let y = 96
  for (const line of wrapText(ctx, title, W - 112, 3)) {
    ctx.fillText(line, 56, y)
    y += 44
  }

  const badge = isHit ? "的中" : "不的中"
  const badgeW = 220
  const badgeH = 72
  const bx = (W - badgeW) / 2
  const by = y + 10
  ctx.fillStyle = isHit ? GOLD : "rgba(70,76,72,0.95)"
  roundRect(ctx, bx, by, badgeW, badgeH, 14)
  ctx.fill()
  if (!isHit) {
    ctx.strokeStyle = "rgba(180,188,182,0.9)"
    ctx.lineWidth = 2
    ctx.stroke()
  }
  ctx.textAlign = "center"
  ctx.fillStyle = isHit ? GREEN_DEEP : IVORY
  ctx.font = `800 44px ${FONT}`
  ctx.fillText(badge, W / 2, by + 14)
  ctx.textAlign = "left"
  y = by + badgeH + 28

  const panelH = 220
  ctx.fillStyle = PANEL
  roundRect(ctx, 56, y, W - 112, panelH, 18)
  ctx.fill()
  ctx.strokeStyle = LINE
  ctx.lineWidth = 2
  ctx.stroke()

  const pnlLabel = pnl >= 0 ? `+${pnl.toLocaleString("ja-JP")}` : `-${Math.abs(pnl).toLocaleString("ja-JP")}`
  const stats = [
    `投資額：${input.stake.toLocaleString("ja-JP")}円`,
    `払戻金額：${input.payout.toLocaleString("ja-JP")}円`,
    `今回収支：${pnlLabel}円`,
  ]
  ctx.fillStyle = IVORY
  ctx.font = `700 32px ${FONT}`
  let sy = y + 36
  for (const line of stats) {
    ctx.fillText(line, 84, sy)
    sy += 52
  }

  const bankY = y + panelH + 24
  const bankH = 110
  ctx.fillStyle = PANEL
  roundRect(ctx, 56, bankY, W - 112, bankH, 18)
  ctx.fill()
  ctx.strokeStyle = GOLD
  ctx.lineWidth = 1.8
  ctx.stroke()
  ctx.textAlign = "center"
  ctx.fillStyle = GOLD_BRIGHT
  ctx.font = `700 30px ${FONT}`
  ctx.fillText(
    `推定残高：${initial.toLocaleString("ja-JP")}円 → ${current.toLocaleString("ja-JP")}円`,
    W / 2,
    bankY + 38
  )
  ctx.fillStyle = MUTED
  ctx.font = `600 20px ${FONT}`
  ctx.fillText("1万円スタート検証（当該レース反映モデル）", W / 2, bankY + 74)
  ctx.textAlign = "left"

  drawLogo(ctx, W, H - 88)
}

export function renderBattleEntryCardDataUrl(input: BattleEntryCardInput): string {
  const canvas = document.createElement("canvas")
  drawBattleEntry(canvas, input)
  return canvas.toDataURL("image/png")
}

export function renderBattleResultCardDataUrl(input: BattleResultCardInput): string {
  const canvas = document.createElement("canvas")
  drawBattleResult(canvas, input)
  return canvas.toDataURL("image/png")
}

export function battleResultFromPlan(
  plan: StatPlanView,
  payouts: ConfirmedPayout[] | null | undefined,
  unitYen = 100
) {
  const settled = settleStatPlan(plan, payouts ?? null)
  const payout = settled ? Object.values(settled).reduce((sum, cell) => sum + cell.returned, 0) : 0
  const stake = plan.tickets.length * unitYen
  return { stake, payout }
}

export function battleSnsPageUrl(raceId: string, view: "entry" | "result") {
  const params = new URLSearchParams({ race: raceId, view })
  if (typeof window !== "undefined") {
    return `${window.location.origin}/sns/battle?${params.toString()}`
  }
  const host = siteHostLabel()
  const base = host ? `https://${host}` : ""
  return `${base}/sns/battle?${params.toString()}`
}