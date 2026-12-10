import type { GradedSnsBundle, SnsBarStat, SnsDangerHorse, SnsMarkRow } from "@/lib/sns-post-data"

export const IG_WIDTH = 1080
export const IG_HEIGHT = 1350
export const X_WIDTH = 1080
export const X_HEIGHT = 1440

const FONT_SANS = '"Yu Gothic", "Yu Gothic UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif'
const FONT_SERIF = '"Yu Mincho", "Hiragino Mincho ProN", "Yu Gothic", serif'
const IMAGE_ODDS_NOTE = "※オッズ・期待値は出力時点の数値です（発走10分前に最終確定）"

const C = {
  darkBg: "#102d25",
  darkGreen: "#14382f",
  forest: "#1b4332",
  forestSoft: "#235340",
  gold: "#e4c56a",
  goldRich: "#b7791f",
  goldDark: "#8c5c15",
  goldSoft: "#fdf6e7",
  ivory: "#faf9f5",
  ivoryDeep: "#f2efe6",
  white: "#ffffff",
  border: "#e2dfd4",
  borderStrong: "#d2cbb8",
  ink: "#1a202c",
  muted: "#4a5568",
  softWhite: "#f6f3ea",
  softWhiteMuted: "rgba(246, 243, 234, 0.78)",
  profit: "#15803d",
  profitLight: "#7dcea0",
  profitBg: "#ecfdf5",
  profitBorder: "#86efac",
  danger: "#b91c1c",
  dangerLight: "#f87171",
  dangerBg: "#fef2f2",
  dangerBorder: "#fca5a5",
  warn: "#b45309",
  warnBg: "#fffbeb",
  warnBorder: "#fcd34d",
}

const GATE_TONES: Record<number, { bg: string; fg: string; stroke?: string }> = {
  1: { bg: "#ffffff", fg: "#1a1a1a", stroke: "#8a8a8a" },
  2: { bg: "#18181b", fg: "#ffffff" },
  3: { bg: "#dc2626", fg: "#ffffff" },
  4: { bg: "#1d4ed8", fg: "#ffffff" },
  5: { bg: "#facc15", fg: "#1a1a1a" },
  6: { bg: "#15803d", fg: "#ffffff" },
  7: { bg: "#f97316", fg: "#1a1a1a" },
  8: { bg: "#f472b6", fg: "#1a1a1a" },
}

const MARK_COLORS: Record<string, string> = {
  "◎": "#dc2626",
  "○": "#1d4ed8",
  "▲": "#15803d",
  "☆": "#b7791f",
  "△": "#ea580c",
  "×": "#be123c",
}

export type RenderedSnsSlide = {
  id: string
  index: number
  title: string
  subtitle: string
  filename: string
  width: number
  height: number
  dataUrl: string
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text) return ""
  if (ctx.measureText(text).width <= maxWidth) return text
  let trimmed = text
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1)
  }
  return `${trimmed}…`
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  if (!text) return []
  const lines: string[] = []
  let line = ""
  for (const ch of text) {
    if (ch === "\n") {
      lines.push(line)
      line = ""
      if (lines.length === maxLines) break
      continue
    }
    const trial = line + ch
    if (line && ctx.measureText(trial).width > maxWidth) {
      lines.push(line)
      line = ch
      if (lines.length === maxLines) break
    } else {
      line = trial
    }
  }
  if (lines.length < maxLines && line) lines.push(line)
  const usedChars = lines.join("").length
  const plainLen = text.replace(/\n/g, "").length
  if (usedChars < plainLen && lines.length > 0) {
    let last = lines[lines.length - 1] ?? ""
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1)
    }
    lines[lines.length - 1] = `${last}…`
  }
  return lines
}

function fillRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
  stroke?: string,
  lineWidth = 1.5
) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fillStyle = fill
  ctx.fill()
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }
}

function drawLabGrid(ctx: CanvasRenderingContext2D, w: number, h: number, dark: boolean) {
  ctx.save()
  ctx.strokeStyle = dark ? "rgba(228, 197, 106, 0.055)" : "rgba(27, 67, 50, 0.045)"
  ctx.lineWidth = 1
  const step = 48
  for (let x = step; x < w; x += step) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = step; y < h; y += step) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  ctx.restore()
}

function drawDarkBase(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const grad = ctx.createLinearGradient(0, 0, w, h)
  grad.addColorStop(0, "#174237")
  grad.addColorStop(0.55, C.darkGreen)
  grad.addColorStop(1, "#0b221b")
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)
  drawLabGrid(ctx, w, h, true)

  // ゴールドの上下アクセントライン＆微細な内枠
  const goldGrad = ctx.createLinearGradient(0, 0, w, 0)
  goldGrad.addColorStop(0, "#b7791f")
  goldGrad.addColorStop(0.5, "#f3dc92")
  goldGrad.addColorStop(1, "#b7791f")
  ctx.fillStyle = goldGrad
  ctx.fillRect(0, 0, w, 12)
  ctx.fillRect(0, h - 12, w, 12)

  ctx.strokeStyle = "rgba(228, 197, 106, 0.25)"
  ctx.lineWidth = 2
  ctx.strokeRect(24, 24, w - 48, h - 48)
}

function drawLightBase(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = C.ivory
  ctx.fillRect(0, 0, w, h)
  drawLabGrid(ctx, w, h, false)
  ctx.fillStyle = C.forest
  ctx.fillRect(0, 0, w, 10)
  ctx.fillStyle = C.gold
  ctx.fillRect(0, 10, w, 4)
}

function drawGateBox(
  ctx: CanvasRenderingContext2D,
  gate: number,
  numberText: string,
  x: number,
  y: number,
  size: number,
  fontSize: number
) {
  const tone = GATE_TONES[gate] ?? { bg: "#e2e8f0", fg: "#1a202c" }
  fillRoundRect(ctx, x, y, size, size, 8, tone.bg, tone.stroke, 1.5)
  ctx.save()
  ctx.fillStyle = tone.fg
  ctx.font = `700 ${fontSize}px ${FONT_SANS}`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(numberText, x + size / 2, y + size / 2 + 1)
  ctx.restore()
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: {
    bg: string
    fg: string
    border?: string
    fontSize?: number
    padX?: number
    height?: number
    bold?: boolean
  }
) {
  const fontSize = opts.fontSize ?? 22
  const padX = opts.padX ?? 18
  const height = opts.height ?? fontSize + 18
  ctx.save()
  ctx.font = `${opts.bold === false ? 600 : 700} ${fontSize}px ${FONT_SANS}`
  const textW = ctx.measureText(text).width
  const w = textW + padX * 2
  fillRoundRect(ctx, x, y, w, height, height / 2, opts.bg, opts.border, 1.5)
  ctx.fillStyle = opts.fg
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(text, x + w / 2, y + height / 2 + 1)
  ctx.restore()
  return w
}

function drawLightHeader(
  ctx: CanvasRenderingContext2D,
  w: number,
  bundle: GradedSnsBundle,
  kicker: string,
  title: string,
  slideNum: number,
  totalSlides: number,
  compact = false
) {
  const padX = compact ? 52 : 56
  const topY = compact ? 28 : 34

  ctx.save()
  ctx.textBaseline = "top"
  ctx.textAlign = "left"

  // 左：ブランド＆レース名ミニタグ
  ctx.fillStyle = C.goldRich
  ctx.font = `700 ${compact ? 18 : 20}px ${FONT_SANS}`
  ctx.fillText(`SUITEI TURF LAB  |  ${kicker}`, padX, topY)

  // 右：スライド番号バッジ
  const pageText = `${slideNum} / ${totalSlides}`
  ctx.font = `700 ${compact ? 19 : 21}px ${FONT_SANS}`
  const pageW = ctx.measureText(pageText).width + 28
  fillRoundRect(ctx, w - padX - pageW, topY - 4, pageW, compact ? 32 : 36, 18, C.forest)
  ctx.fillStyle = C.gold
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(pageText, w - padX - pageW / 2, topY - 4 + (compact ? 16 : 18))

  // メイン見出しと右上のレース名が重ならないよう、入るまで文字サイズだけを下げる
  const titleY = topY + (compact ? 28 : 34)
  const raceRight = `${bundle.raceName} (${bundle.gradeBadge}) · ${bundle.courseSummary}`
  const gap = compact ? 24 : 32
  let titleSize = compact ? 34 : 40
  let raceSize = compact ? 18 : 20
  const fits = () => {
    ctx.font = `700 ${titleSize}px ${FONT_SANS}`
    const titleW = ctx.measureText(title).width
    ctx.font = `700 ${raceSize}px ${FONT_SANS}`
    const raceW = ctx.measureText(raceRight).width
    return titleW + raceW + gap <= w - padX * 2
  }
  while (!fits() && (raceSize > 14 || titleSize > 26)) {
    if (raceSize > 14) raceSize -= 1
    else titleSize -= 1
  }
  ctx.font = `700 ${raceSize}px ${FONT_SANS}`
  const raceW = Math.min(ctx.measureText(raceRight).width, Math.floor((w - padX * 2) * 0.42))
  const titleMax = Math.max(160, w - padX * 2 - raceW - gap)

  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.forest
  ctx.font = `700 ${titleSize}px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, title, titleMax), padX, titleY)

  ctx.textAlign = "right"
  ctx.fillStyle = C.muted
  ctx.font = `700 ${raceSize}px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, raceRight, raceW), w - padX, titleY + Math.max(4, Math.round((titleSize - raceSize) / 2)))

  // アンダーライン
  const lineY = titleY + (compact ? 48 : 58)
  ctx.fillStyle = C.goldRich
  ctx.fillRect(padX, lineY, 120, 4)
  ctx.fillStyle = C.border
  ctx.fillRect(padX + 124, lineY + 1, w - padX * 2 - 124, 2)
  ctx.restore()
  return lineY + (compact ? 18 : 24)
}

function drawLightFooter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bundle: GradedSnsBundle,
  slideNum: number,
  totalSlides: number,
  compact = false
) {
  const padX = compact ? 52 : 56
  const y = h - (compact ? 44 : 58)
  ctx.save()
  ctx.fillStyle = C.border
  ctx.fillRect(padX, y - 12, w - padX * 2, 1.5)
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = C.forest
  ctx.font = `700 ${compact ? 17 : 19}px ${FONT_SANS}`
  ctx.fillText("翠蹄 - SUITEI TURF LAB", padX, y + 6)
  ctx.fillStyle = C.muted
  ctx.font = `600 ${compact ? 16 : 18}px ${FONT_SANS}`
  ctx.fillText("suitei-keiba-app.vercel.app", padX + (compact ? 225 : 255), y + 6)

  // オッズ変動・最終確定の注記
  if (compact) {
    ctx.textAlign = "center"
    ctx.fillStyle = C.muted
    ctx.font = `600 15px ${FONT_SANS}`
    ctx.fillText(IMAGE_ODDS_NOTE, w / 2 + 120, y + 6)
  } else {
    ctx.textAlign = "left"
    ctx.fillStyle = C.muted
    ctx.font = `600 15px ${FONT_SANS}`
    ctx.fillText(IMAGE_ODDS_NOTE, padX, y + 34)
  }

  // ドットページインジケータ
  const dotR = compact ? 5 : 6
  const gap = compact ? 18 : 22
  const totalW = (totalSlides - 1) * gap
  const startX = w - padX - totalW - dotR
  for (let i = 1; i <= totalSlides; i += 1) {
    ctx.beginPath()
    ctx.arc(startX + (i - 1) * gap, y + 6, i === slideNum ? dotR + 1.5 : dotR, 0, Math.PI * 2)
    ctx.fillStyle = i === slideNum ? C.goldRich : "#cbd5ce"
    ctx.fill()
  }
  ctx.restore()
}

/** スピードメーター風の半円波乱度ゲージ */
function drawChaosSpeedometer(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  meterValue: number,
  level: string,
  upsetTier: string
) {
  ctx.save()

  // 背景の半円グロー
  const glow = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.15)
  glow.addColorStop(0, "rgba(228, 197, 106, 0.16)")
  glow.addColorStop(1, "rgba(228, 197, 106, 0)")
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(cx, cy, radius * 1.15, Math.PI, Math.PI * 2)
  ctx.fill()

  const trackW = Math.round(radius * 0.19)
  const segments = [
    { start: 0, end: 0.24, color: "#34d399", label: "本命" },
    { start: 0.26, end: 0.49, color: "#facc15", label: "中波乱" },
    { start: 0.51, end: 0.74, color: "#fb923c", label: "波乱含" },
    { start: 0.76, end: 1.0, color: "#f87171", label: "大警戒" },
  ]

  // 外周ベースリング
  ctx.strokeStyle = "rgba(255,255,255,0.09)"
  ctx.lineWidth = trackW + 10
  ctx.lineCap = "butt"
  ctx.beginPath()
  ctx.arc(cx, cy, radius, Math.PI, Math.PI * 2)
  ctx.stroke()

  // 4ゾーンのアーク
  for (const seg of segments) {
    const a0 = Math.PI + seg.start * Math.PI
    const a1 = Math.PI + seg.end * Math.PI
    ctx.strokeStyle = seg.color
    ctx.lineWidth = trackW
    ctx.lineCap = "butt"
    ctx.beginPath()
    ctx.arc(cx, cy, radius, a0, a1)
    ctx.stroke()
  }

  // 内側目盛りリング
  const innerR = radius - trackW * 0.85
  ctx.strokeStyle = "rgba(228, 197, 106, 0.35)"
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(cx, cy, innerR, Math.PI, Math.PI * 2)
  ctx.stroke()

  // 目盛りティック
  for (let i = 0; i <= 20; i += 1) {
    const frac = i / 20
    const ang = Math.PI + frac * Math.PI
    const isMajor = i % 5 === 0
    const r0 = radius + trackW * 0.52 + 4
    const r1 = r0 + (isMajor ? 14 : 7)
    ctx.strokeStyle = isMajor ? C.gold : "rgba(246, 243, 234, 0.35)"
    ctx.lineWidth = isMajor ? 2.5 : 1.5
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0)
    ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1)
    ctx.stroke()
  }

  // 左右端のラベル
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 ${Math.round(radius * 0.09)}px ${FONT_SANS}`
  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillText("堅実 0", cx - radius - trackW * 0.4, cy + 12)
  ctx.textAlign = "right"
  ctx.fillText("100 大荒れ", cx + radius + trackW * 0.4, cy + 12)

  // 針の描画
  const clamped = Math.max(4, Math.min(96, meterValue))
  const needleAng = Math.PI + (clamped / 100) * Math.PI
  const needleLen = radius - trackW * 0.25
  const perpAng = needleAng + Math.PI / 2
  const baseHalf = Math.max(8, radius * 0.045)

  ctx.save()
  ctx.shadowColor = "rgba(0, 0, 0, 0.45)"
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 4
  ctx.beginPath()
  ctx.moveTo(cx + Math.cos(needleAng) * needleLen, cy + Math.sin(needleAng) * needleLen)
  ctx.lineTo(cx + Math.cos(perpAng) * baseHalf, cy + Math.sin(perpAng) * baseHalf)
  ctx.lineTo(cx - Math.cos(needleAng) * (baseHalf * 1.5), cy - Math.sin(needleAng) * (baseHalf * 1.5))
  ctx.lineTo(cx - Math.cos(perpAng) * baseHalf, cy - Math.sin(perpAng) * baseHalf)
  ctx.closePath()
  const needleGrad = ctx.createLinearGradient(cx, cy - needleLen, cx, cy)
  needleGrad.addColorStop(0, "#fff4cc")
  needleGrad.addColorStop(1, C.gold)
  ctx.fillStyle = needleGrad
  ctx.fill()
  ctx.restore()

  // センターハブ
  const hubR = Math.max(16, radius * 0.085)
  ctx.beginPath()
  ctx.arc(cx, cy, hubR, 0, Math.PI * 2)
  ctx.fillStyle = C.gold
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx, cy, hubR * 0.52, 0, Math.PI * 2)
  ctx.fillStyle = C.darkGreen
  ctx.fill()

  // 数値と判定ラベル（メーター下）
  const levelColor =
    level === "大警戒"
      ? "#fca5a5"
      : level === "波乱含み"
        ? "#fdba74"
        : level === "中波乱"
          ? "#fde047"
          : "#86efac"

  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 ${Math.round(radius * 0.088)}px ${FONT_SANS}`
  ctx.fillText(`CHAOS INDEX  /  AI判定: ${upsetTier}`, cx, cy + hubR + 18)

  ctx.fillStyle = C.softWhite
  ctx.font = `700 ${Math.round(radius * 0.25)}px ${FONT_SANS}`
  ctx.fillText(`${meterValue}`, cx - Math.round(radius * 0.34), cy + hubR + 48)

  // 波乱度レベルバッジ
  const badgeFont = Math.round(radius * 0.145)
  ctx.font = `700 ${badgeFont}px ${FONT_SANS}`
  const bw = ctx.measureText(level).width + 44
  const bh = badgeFont + 24
  const bx = cx + Math.round(radius * 0.02)
  const by = cy + hubR + 54
  fillRoundRect(ctx, bx, by, bw, bh, bh / 2, "rgba(255,255,255,0.12)", levelColor, 2)
  ctx.fillStyle = levelColor
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(level, bx + bw / 2, by + bh / 2 + 1)

  ctx.restore()
}

function drawStrategyTone(kind: GradedSnsBundle["strategy"]["kind"]) {
  if (kind === "strike") return { bg: "#fdf6e7", fg: "#975a16", border: "#b7791f" }
  if (kind === "solid") return { bg: "#ecfdf5", fg: "#14532d", border: "#86efac" }
  if (kind === "pass") return { bg: "#fffbeb", fg: "#92400e", border: "#fcd34d" }
  return { bg: "#f4f6f3", fg: "#1b4332", border: "#cbd5ce" }
}

/** 7段階ドットゲージ（低回収条件） */
function drawSevenDots(ctx: CanvasRenderingContext2D, x: number, y: number, count: number, radius = 7, gap = 20) {
  ctx.save()
  const active = Math.max(0, Math.min(7, count))
  for (let i = 0; i < 7; i += 1) {
    ctx.beginPath()
    ctx.arc(x + i * gap + radius, y + radius, radius, 0, Math.PI * 2)
    ctx.fillStyle = i < active ? (active >= 4 ? C.danger : "#e11d48") : "#e2e8f0"
    ctx.fill()
  }
  ctx.restore()
}

function drawHorizontalStatBars(
  ctx: CanvasRenderingContext2D,
  items: SnsBarStat[],
  x: number,
  y: number,
  w: number,
  rowH: number,
  isGate: boolean
) {
  const maxShow = Math.max(45, ...items.map((i) => i.showRate))
  const labelW = isGate ? 92 : 108
  const rightInfoW = 248
  const barX = x + labelW
  const barW = Math.max(120, w - labelW - rightInfoW - 18)

  items.forEach((item, idx) => {
    const ry = y + idx * rowH
    const cy = ry + rowH / 2

    if (isGate && item.gateNumber) {
      drawGateBox(ctx, item.gateNumber, `${item.gateNumber}`, x, cy - 17, 34, 19)
      ctx.fillStyle = C.ink
      ctx.font = `700 22px ${FONT_SANS}`
      ctx.textAlign = "left"
      ctx.textBaseline = "middle"
      ctx.fillText("枠", x + 42, cy + 1)
    } else {
      ctx.fillStyle = item.highlight ? C.forest : C.ink
      ctx.font = `700 24px ${FONT_SANS}`
      ctx.textAlign = "left"
      ctx.textBaseline = "middle"
      ctx.fillText(item.label, x, cy + 1)
    }

    // トラック
    const barH = isGate ? 18 : 24
    fillRoundRect(ctx, barX, cy - barH / 2, barW, barH, barH / 2, "#ebe9df")

    // バー本体
    const fillW = Math.max(10, (item.showRate / maxShow) * barW)
    const barGrad = ctx.createLinearGradient(barX, 0, barX + fillW, 0)
    if (item.highlight) {
      barGrad.addColorStop(0, C.forest)
      barGrad.addColorStop(1, C.goldRich)
    } else {
      barGrad.addColorStop(0, "#3a6b58")
      barGrad.addColorStop(1, "#5c8c78")
    }
    fillRoundRect(ctx, barX, cy - barH / 2, fillW, barH, barH / 2, barGrad)

    // 右数値（複勝率 ＋ 単/複回収率）
    ctx.textBaseline = "middle"
    ctx.textAlign = "right"
    ctx.fillStyle = item.highlight ? C.forest : C.ink
    ctx.font = `700 ${isGate ? 21 : 23}px ${FONT_SANS}`
    ctx.fillText(`${item.showRate.toFixed(1)}%`, x + w - 156, cy + 1)

    const hotRoi = item.winRoi >= 100 || item.placeRoi >= 100
    ctx.fillStyle = hotRoi ? C.profit : C.muted
    ctx.font = `${hotRoi ? 700 : 600} ${isGate ? 18 : 19}px ${FONT_SANS}`
    ctx.fillText(`単${Math.round(item.winRoi)}% 複${Math.round(item.placeRoi)}%`, x + w, cy + 1)
  })
}

// =============================================================================
// Instagram 4:5 (1080 x 1350) 全7枚
// =============================================================================

function drawIgSlide1Cover(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawDarkBase(ctx, IG_WIDTH, IG_HEIGHT)
  const padX = 64

  // トップブランドバー
  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillStyle = C.gold
  ctx.font = `700 24px ${FONT_SANS}`
  ctx.fillText("SUITEI TURF LAB  ·  DATA REPORT", padX, 56)

  ctx.textAlign = "right"
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 22px ${FONT_SANS}`
  ctx.fillText(b.lockLabel, IG_WIDTH - padX, 58)

  // グレードバッジ＋日時・場
  ctx.textAlign = "left"
  const badgeW = drawPill(ctx, b.gradeBadge, padX, 112, {
    bg: C.gold,
    fg: C.darkGreen,
    fontSize: 28,
    padX: 24,
    height: 48,
  })
  ctx.fillStyle = C.softWhite
  ctx.font = `700 28px ${FONT_SANS}`
  ctx.fillText(`${b.dateLabel}  ${b.venue}${b.raceNo}R`, padX + badgeW + 18, 121)

  // レース名（最大2行）
  ctx.fillStyle = C.white
  ctx.font = `700 62px ${FONT_SERIF}`
  const nameLines = wrapLines(ctx, b.raceName, IG_WIDTH - padX * 2, 2)
  let curY = 186
  for (const line of nameLines) {
    ctx.fillText(line, padX, curY)
    curY += 74
  }

  // コース・馬場情報ライン
  ctx.fillStyle = C.gold
  ctx.font = `700 27px ${FONT_SANS}`
  ctx.fillText(b.courseDetail, padX, curY + 4)
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 22px ${FONT_SANS}`
  ctx.fillText(`${b.trackSummary}${b.postTime ? `  /  発走 ${b.postTime}` : ""}`, padX, curY + 42)

  // 中央メーターカード
  const panelY = Math.max(396, curY + 92)
  const panelH = 486
  fillRoundRect(
    ctx,
    padX,
    panelY,
    IG_WIDTH - padX * 2,
    panelH,
    26,
    "rgba(255, 255, 255, 0.055)",
    "rgba(228, 197, 106, 0.35)",
    2
  )
  ctx.fillStyle = C.gold
  ctx.font = `700 22px ${FONT_SANS}`
  ctx.textAlign = "center"
  ctx.fillText("AI 波乱度スピードメーター", IG_WIDTH / 2, panelY + 26)

  drawChaosSpeedometer(
    ctx,
    IG_WIDTH / 2,
    panelY + 306,
    208,
    b.chaos.meterValue,
    b.chaos.level,
    b.chaos.upsetTier
  )

  // 下部KPI 3カード
  const kpiY = panelY + panelH + 28
  const kpiGap = 20
  const kpiW = (IG_WIDTH - padX * 2 - kpiGap * 2) / 3
  const kpiH = 152

  const kpis = [
    {
      label: "勝負度判定",
      value: b.strategy.shortLabel,
      sub: b.strategy.kind === "strike" ? "妙味特注◎あり" : b.strategy.kind === "solid" ? "軸信頼度高め" : b.strategy.kind === "pass" ? "紛れ警戒" : "標準バランス",
      accent: C.gold,
    },
    {
      label: b.chaos.probFav1Loses !== null ? "1番人気 敗退予測" : "過去1人気 勝率",
      value:
        b.chaos.probFav1Loses !== null
          ? `${(b.chaos.probFav1Loses * 100).toFixed(0)}%`
          : b.chaos.courseFavWinRate !== null
            ? `${b.chaos.courseFavWinRate.toFixed(1)}%`
            : "—",
      sub: b.chaos.probFav1Loses !== null ? "AIレース波乱モデル" : "同コース過去統計",
      accent: b.chaos.probFav1Loses !== null && b.chaos.probFav1Loses >= 0.65 ? "#fca5a5" : C.profitLight,
    },
    {
      label: "注目データ",
      value: b.dangerHorses.length > 0 ? `危険馬 ${b.dangerHorses.length}頭` : `推奨 ${b.marks.length}頭`,
      sub: b.courseTrends.bestStyleLabel !== "—" ? `有利:${b.courseTrends.bestStyleLabel.split("（")[0]}` : "全頭AI評価済",
      accent: C.softWhite,
    },
  ]

  kpis.forEach((kpi, idx) => {
    const kx = padX + idx * (kpiW + kpiGap)
    fillRoundRect(ctx, kx, kpiY, kpiW, kpiH, 18, "rgba(255, 255, 255, 0.07)", "rgba(228, 197, 106, 0.28)", 1.5)
    ctx.textAlign = "center"
    ctx.textBaseline = "top"
    ctx.fillStyle = C.softWhiteMuted
    ctx.font = `600 20px ${FONT_SANS}`
    ctx.fillText(kpi.label, kx + kpiW / 2, kpiY + 22)

    ctx.fillStyle = kpi.accent
    ctx.font = `700 34px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, kpi.value, kpiW - 24), kx + kpiW / 2, kpiY + 58)

    ctx.fillStyle = C.softWhiteMuted
    ctx.font = `600 18px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, kpi.sub, kpiW - 24), kx + kpiW / 2, kpiY + 110)
  })

  // 最下部スワイプ誘導＆オッズ注記
  const footY = IG_HEIGHT - 112
  ctx.fillStyle = "rgba(228, 197, 106, 0.35)"
  ctx.fillRect(padX, footY, IG_WIDTH - padX * 2, 1.5)

  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = C.gold
  ctx.font = `700 24px ${FONT_SANS}`
  ctx.fillText("翠蹄 - SUITEI TURF LAB", padX, footY + 34)

  ctx.textAlign = "right"
  ctx.fillStyle = C.softWhite
  ctx.font = `700 22px ${FONT_SANS}`
  ctx.fillText("SWIPE FOR DATA  →   1 / 7", IG_WIDTH - padX, footY + 34)

  ctx.textAlign = "center"
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 16px ${FONT_SANS}`
  ctx.fillText(IMAGE_ODDS_NOTE, IG_WIDTH / 2, footY + 70)
}

function drawIgSlide2CourseTrends(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, IG_WIDTH, IG_HEIGHT)
  const padX = 56
  let y = drawLightHeader(ctx, IG_WIDTH, b, "COURSE ANALYTICS", "コース攻略データ（脚質・枠順）", 2, 7)

  // メタ帯
  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillStyle = C.muted
  ctx.font = `600 21px ${FONT_SANS}`
  const metaText = b.courseTrends.ready
    ? `集計期間：${b.courseTrends.spanLabel}（${b.courseSummary}・延べ ${b.courseTrends.totalStarts.toLocaleString()}走）｜棒グラフ＝複勝率`
    : `${b.courseSummary} のコース統計データ`
  ctx.fillText(truncateText(ctx, metaText, IG_WIDTH - padX * 2), padX, y)
  y += 38

  // 上段カード：脚質別
  const styleCardH = 340
  fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, styleCardH, 22, C.white, C.border, 2)
  ctx.fillStyle = C.forest
  ctx.font = `700 27px ${FONT_SANS}`
  ctx.fillText("脚質別 好走率＆回収率", padX + 28, y + 24)
  if (b.courseTrends.bestStyleLabel !== "—") {
    const label = `有利脚質：${b.courseTrends.bestStyleLabel}`
    ctx.font = `700 19px ${FONT_SANS}`
    const lw = ctx.measureText(label).width + 28
    drawPill(ctx, label, IG_WIDTH - padX - 24 - lw, y + 20, {
      bg: C.goldSoft,
      fg: C.goldDark,
      border: C.goldRich,
      fontSize: 19,
      padX: 14,
      height: 36,
    })
  }
  if (b.courseTrends.styles.length > 0) {
    drawHorizontalStatBars(ctx, b.courseTrends.styles, padX + 28, y + 76, IG_WIDTH - padX * 2 - 56, 60, false)
  } else {
    ctx.fillStyle = C.muted
    ctx.font = `600 24px ${FONT_SANS}`
    ctx.textAlign = "center"
    ctx.fillText("同コースの脚質別サンプル集計中", IG_WIDTH / 2, y + 170)
    ctx.textAlign = "left"
  }

  y += styleCardH + 26

  // 下段カード：枠順別（1〜8枠）
  const gateCardH = 564
  fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, gateCardH, 22, C.white, C.border, 2)
  ctx.fillStyle = C.forest
  ctx.font = `700 27px ${FONT_SANS}`
  ctx.fillText("枠順別 好走率＆回収率（1枠〜8枠）", padX + 28, y + 24)
  if (b.courseTrends.bestGateLabel !== "—") {
    const label = `好走枠：${b.courseTrends.bestGateLabel}`
    ctx.font = `700 19px ${FONT_SANS}`
    const lw = ctx.measureText(label).width + 28
    drawPill(ctx, label, IG_WIDTH - padX - 24 - lw, y + 20, {
      bg: C.profitBg,
      fg: C.profit,
      border: C.profitBorder,
      fontSize: 19,
      padX: 14,
      height: 36,
    })
  }

  if (b.courseTrends.gates.length > 0) {
    drawHorizontalStatBars(ctx, b.courseTrends.gates, padX + 28, y + 78, IG_WIDTH - padX * 2 - 56, 58, true)
  } else {
    ctx.fillStyle = C.muted
    ctx.font = `600 24px ${FONT_SANS}`
    ctx.textAlign = "center"
    ctx.fillText("同コースの枠順別サンプル集計中", IG_WIDTH / 2, y + 280)
    ctx.textAlign = "left"
  }

  // 下部凡例
  ctx.fillStyle = C.muted
  ctx.font = `600 18px ${FONT_SANS}`
  ctx.fillText("※単・複の回収率が100%以上の条件は緑字で強調表示", padX + 28, y + gateCardH - 36)

  drawLightFooter(ctx, IG_WIDTH, IG_HEIGHT, b, 2, 7)
}

function drawIgSlide3Elimination(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, IG_WIDTH, IG_HEIGHT)
  const padX = 56
  let y = drawLightHeader(ctx, IG_WIDTH, b, "ELIMINATION DATA", "データで斬る！コース消去データ", 3, 7)

  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillStyle = C.muted
  ctx.font = `600 21px ${FONT_SANS}`
  ctx.fillText(
    `${b.courseSummary}（${b.courseTrends.spanLabel}・30走以上）で単勝回収60%未満＆複勝回収80%未満の割引条件`,
    padX,
    y
  )
  y += 40

  const rows = b.courseTrends.eliminations.slice(0, 5)
  if (rows.length === 0) {
    fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, 260, 22, C.white, C.border, 2)
    ctx.fillStyle = C.forest
    ctx.font = `700 30px ${FONT_SANS}`
    ctx.textAlign = "center"
    ctx.fillText("顕著なコース消去条件（30走以上）は見当たりません", IG_WIDTH / 2, y + 95)
    ctx.fillStyle = C.muted
    ctx.font = `600 22px ${FONT_SANS}`
    ctx.fillText("紛れが少なく実力・AIスコア順の比較が有効な条件です", IG_WIDTH / 2, y + 150)
    ctx.textAlign = "left"
    y += 290
  } else {
    const cardH = 152
    const gap = 16
    rows.forEach((item, idx) => {
      const cy = y + idx * (cardH + gap)
      fillRoundRect(ctx, padX, cy, IG_WIDTH - padX * 2, cardH, 20, C.white, C.dangerBorder, 2)
      // 左アクセントバー
      fillRoundRect(ctx, padX, cy, 10, cardH, 6, C.danger)

      // 番号＋軸＋条件名
      const tagW = drawPill(ctx, `消去 ${idx + 1}`, padX + 26, cy + 18, {
        bg: C.dangerBg,
        fg: C.danger,
        border: C.dangerBorder,
        fontSize: 19,
        padX: 14,
        height: 34,
      })
      ctx.fillStyle = C.muted
      ctx.font = `700 21px ${FONT_SANS}`
      ctx.textAlign = "left"
      ctx.textBaseline = "middle"
      ctx.fillText(item.axis, padX + 26 + tagW + 14, cy + 35)

      ctx.fillStyle = C.ink
      ctx.font = `700 30px ${FONT_SANS}`
      ctx.textBaseline = "top"
      ctx.fillText(truncateText(ctx, item.label, 520), padX + 26, cy + 62)

      // 右側データボックス
      const statX = IG_WIDTH - padX - 310
      fillRoundRect(ctx, statX, cy + 18, 286, 70, 14, "#faf7f7", "#f3d6d6", 1.5)
      ctx.textAlign = "center"
      ctx.fillStyle = C.danger
      ctx.font = `700 25px ${FONT_SANS}`
      ctx.fillText(`複勝率 ${item.showRate.toFixed(1)}%`, statX + 143, cy + 28)
      ctx.fillStyle = C.muted
      ctx.font = `600 18px ${FONT_SANS}`
      ctx.fillText(`単回収 ${Math.round(item.winRoi)}% / 複回収 ${Math.round(item.placeRoi)}% (${item.starts}走)`, statX + 143, cy + 60)

      // 下段：今回の該当馬
      ctx.textAlign = "left"
      ctx.fillStyle = C.forest
      ctx.font = `700 19px ${FONT_SANS}`
      const matchPrefix = "今回該当："
      ctx.fillText(matchPrefix, padX + 26, cy + 112)
      const matchedStr =
        item.matchedHorses.length > 0
          ? item.matchedHorses
              .slice(0, 5)
              .map((h) => `${h.number}番${h.name}`)
              .join(" / ") + (item.matchedHorses.length > 5 ? ` 他${item.matchedHorses.length - 5}頭` : "")
          : "該当馬なし（クリア）"
      ctx.fillStyle = item.matchedHorses.length > 0 ? C.danger : C.profit
      ctx.font = `700 19px ${FONT_SANS}`
      ctx.fillText(truncateText(ctx, matchedStr, IG_WIDTH - padX * 2 - 150), padX + 124, cy + 112)
    })
    y += rows.length * (cardH + gap) + 12
  }

  // 下段：好走買い条件ミニカード
  if (b.courseTrends.buys.length > 0 && y < IG_HEIGHT - 210) {
    const buyH = Math.min(184, IG_HEIGHT - 86 - y)
    fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, buyH, 20, C.profitBg, C.profitBorder, 2)
    ctx.fillStyle = C.profit
    ctx.font = `700 22px ${FONT_SANS}`
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    ctx.fillText("▲ 逆に狙いたい！同コース高回収条件（回収率100%超）", padX + 26, y + 18)

    b.courseTrends.buys.slice(0, 2).forEach((buy, idx) => {
      const by = y + 58 + idx * 54
      ctx.fillStyle = C.forest
      ctx.font = `700 22px ${FONT_SANS}`
      ctx.fillText(`・${buy.axis}：${truncateText(ctx, buy.label, 420)}`, padX + 28, by)
      ctx.textAlign = "right"
      ctx.fillStyle = C.profit
      ctx.font = `700 21px ${FONT_SANS}`
      ctx.fillText(
        `複勝${buy.showRate.toFixed(1)}% / 単${Math.round(buy.winRoi)}% 複${Math.round(buy.placeRoi)}%`,
        IG_WIDTH - padX - 28,
        by
      )
      ctx.textAlign = "left"
    })
  }

  drawLightFooter(ctx, IG_WIDTH, IG_HEIGHT, b, 3, 7)
}

function drawDangerHorseCard(
  ctx: CanvasRenderingContext2D,
  horse: SnsDangerHorse,
  x: number,
  y: number,
  w: number,
  h: number,
  compact = false
) {
  const isHotDanger = horse.isPopularDanger
  fillRoundRect(
    ctx,
    x,
    y,
    w,
    h,
    compact ? 16 : 20,
    C.white,
    isHotDanger ? C.danger : horse.lowRoi ? C.dangerBorder : C.warnBorder,
    isHotDanger ? 2.5 : 2
  )

  const pad = compact ? 18 : 24
  const boxSize = compact ? 36 : 44
  drawGateBox(ctx, horse.gate, String(horse.number), x + pad, y + (compact ? 14 : 18), boxSize, compact ? 20 : 24)

  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillStyle = C.ink
  ctx.font = `700 ${compact ? 24 : 30}px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, horse.name, w - 340), x + pad + boxSize + 14, y + (compact ? 16 : 20))

  // 人気・オッズ表示
  const oddsText =
    horse.winOdds !== null
      ? `${horse.winOdds.toFixed(1)}倍${horse.popularity ? ` (${horse.popularity}人気)` : ""}`
      : horse.popularity
        ? `${horse.popularity}番人気`
        : "オッズ未確定"
  ctx.fillStyle = C.muted
  ctx.font = `600 ${compact ? 17 : 20}px ${FONT_SANS}`
  ctx.fillText(oddsText, x + pad + boxSize + 14, y + (compact ? 45 : 56))

  // 右上：7段階ドットゲージ＆該当数
  const rightX = x + w - pad
  if (horse.lowRoiCount > 0) {
    const dotR = compact ? 5.5 : 7
    const dotGap = compact ? 15 : 19
    const dotsW = 6 * dotGap + dotR * 2
    drawSevenDots(ctx, rightX - dotsW, y + (compact ? 16 : 20), horse.lowRoiCount, dotR, dotGap)
    ctx.textAlign = "right"
    ctx.fillStyle = horse.lowRoi ? C.danger : C.warn
    ctx.font = `700 ${compact ? 17 : 20}px ${FONT_SANS}`
    ctx.fillText(`低回収 ${horse.lowRoiCount}/7項目`, rightX, y + (compact ? 36 : 44))
  } else if (horse.fadeAlerts.length > 0) {
    ctx.textAlign = "right"
    ctx.fillStyle = C.warn
    ctx.font = `700 ${compact ? 17 : 20}px ${FONT_SANS}`
    ctx.fillText("注意: 危険条件に該当", rightX, y + (compact ? 22 : 28))
  }

  // 下段：危険人気馬バッジ ＋ 該当理由タグ
  let tagX = x + pad
  const tagY = y + h - (compact ? 42 : 52)
  const maxTagRight = x + w - pad

  if (isHotDanger) {
    const wPill = drawPill(ctx, "危険人気馬", tagX, tagY, {
      bg: C.danger,
      fg: C.white,
      fontSize: compact ? 15 : 18,
      padX: compact ? 10 : 12,
      height: compact ? 28 : 34,
    })
    tagX += wPill + 8
  }

  const allReasons = [...horse.fadeAlerts, ...horse.lowRoiReasons]
  for (const reason of allReasons) {
    ctx.font = `700 ${compact ? 15 : 17}px ${FONT_SANS}`
    const estW = ctx.measureText(reason).width + (compact ? 20 : 24)
    if (tagX + estW > maxTagRight) {
      if (tagX < maxTagRight - 46) {
        drawPill(ctx, "…他", tagX, tagY, {
          bg: "#f1f5f9",
          fg: C.muted,
          fontSize: compact ? 14 : 16,
          padX: 10,
          height: compact ? 28 : 34,
        })
      }
      break
    }
    const isAlert = horse.fadeAlerts.includes(reason)
    const pw = drawPill(ctx, reason, tagX, tagY, {
      bg: isAlert ? C.warnBg : C.dangerBg,
      fg: isAlert ? C.warn : C.danger,
      border: isAlert ? C.warnBorder : C.dangerBorder,
      fontSize: compact ? 15 : 17,
      padX: compact ? 10 : 12,
      height: compact ? 28 : 34,
    })
    tagX += pw + 8
  }
}

function drawIgSlide4DangerHorses(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, IG_WIDTH, IG_HEIGHT)
  const padX = 56
  let y = drawLightHeader(ctx, IG_WIDTH, b, "RISK FILTER", "低回収条件・危険馬リスト", 4, 7)

  // ルール説明バー
  fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, 62, 14, C.dangerBg, C.dangerBorder, 1.5)
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.fillStyle = C.danger
  ctx.font = `700 20px ${FONT_SANS}`
  ctx.fillText(
    "判定基準：直近2年データ7項目中3つ以上が平均回収率50%以下、またはAI危険人気馬アラート該当",
    padX + 20,
    y + 31
  )
  y += 82

  const list = b.dangerHorses.length > 0 ? b.dangerHorses.slice(0, 6) : b.cautionHorses.slice(0, 5)
  if (list.length === 0) {
    fillRoundRect(ctx, padX, y + 20, IG_WIDTH - padX * 2, 300, 24, C.profitBg, C.profitBorder, 2)
    ctx.textAlign = "center"
    ctx.textBaseline = "top"
    ctx.fillStyle = C.profit
    ctx.font = `700 36px ${FONT_SANS}`
    ctx.fillText("低回収3項目該当の危険馬なし", IG_WIDTH / 2, y + 100)
    ctx.fillStyle = C.forest
    ctx.font = `600 24px ${FONT_SANS}`
    ctx.fillText("極端に回収率が落ち込む割引馬は見当たりません。", IG_WIDTH / 2, y + 166)
    ctx.fillText("次のスライドのAI総合スコア上位を中心に検討できます。", IG_WIDTH / 2, y + 206)
    ctx.textAlign = "left"
  } else {
    if (b.dangerHorses.length === 0) {
      ctx.fillStyle = C.warn
      ctx.font = `700 21px ${FONT_SANS}`
      ctx.textBaseline = "top"
      ctx.fillText("※3項目以上該当馬は0頭のため、2項目該当の注意馬を表示しています", padX, y)
      y += 34
    }
    const maxCount = Math.min(list.length, 6)
    const availH = IG_HEIGHT - 96 - y
    const gap = 16
    const cardH = Math.min(164, Math.floor((availH - gap * (maxCount - 1)) / maxCount))
    list.slice(0, maxCount).forEach((horse, idx) => {
      drawDangerHorseCard(ctx, horse, padX, y + idx * (cardH + gap), IG_WIDTH - padX * 2, cardH, cardH < 142)
    })
  }

  drawLightFooter(ctx, IG_WIDTH, IG_HEIGHT, b, 4, 7)
}

function drawScoreRowCard(
  ctx: CanvasRenderingContext2D,
  mark: SnsMarkRow,
  x: number,
  y: number,
  w: number,
  h: number,
  wide = false
) {
  const isTop = mark.mark === "◎"
  const isSpecial = mark.valueSpecial
  fillRoundRect(
    ctx,
    x,
    y,
    w,
    h,
    wide ? 14 : 18,
    isTop ? "#fffdf7" : C.white,
    isTop || isSpecial ? C.goldRich : C.border,
    isTop ? 2.5 : 1.5
  )
  if (isTop) {
    fillRoundRect(ctx, x, y, 9, h, 4, C.goldRich)
  }

  const pad = 22

  // 印（Xの縦長カードも上段に寄せ、横長1行にはしない）
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillStyle = MARK_COLORS[mark.mark] ?? C.forest
  ctx.font = `700 ${wide ? 40 : 42}px ${FONT_SERIF}`
  ctx.fillText(mark.mark, x + pad + 20, y + 40)

  // 枠＆馬番
  const boxSize = 42
  drawGateBox(ctx, mark.gate, String(mark.number), x + pad + 54, y + 19, boxSize, wide ? 22 : 23)

  if (wide) {
    // X用 3:4。名前・指標・バー・根拠を上から1カラムで積む
    const infoX = x + pad + 112
    const rightPad = 24
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    ctx.fillStyle = C.ink
    ctx.font = `700 32px ${FONT_SANS}`
    const nameMax = Math.max(160, w - (infoX - x) - 148)
    ctx.fillText(truncateText(ctx, mark.name, nameMax), infoX, y + 16)

    ctx.textAlign = "right"
    ctx.fillStyle = isTop ? C.goldDark : C.forest
    ctx.font = `700 36px ${FONT_SANS}`
    ctx.fillText(String(mark.score), x + w - rightPad, y + 12)
    ctx.fillStyle = C.muted
    ctx.font = `600 14px ${FONT_SANS}`
    ctx.fillText("SCORE", x + w - rightPad, y + 50)

    if (isSpecial) {
      ctx.textAlign = "left"
      ctx.font = `700 32px ${FONT_SANS}`
      const nameW = Math.min(nameMax, ctx.measureText(mark.name).width)
      const pillX = infoX + nameW + 12
      if (pillX + 108 < x + w - 120) {
        drawPill(ctx, "妙味特注", pillX, y + 18, {
          bg: C.goldSoft,
          fg: C.goldDark,
          border: C.goldRich,
          fontSize: 16,
          padX: 10,
          height: 30,
        })
      }
    }

    const metaParts = [
      mark.jockey,
      mark.winOdds ? `${mark.winOdds.toFixed(1)}倍${mark.popularity ? `(${mark.popularity}人気)` : ""}` : "",
      mark.winProb && mark.winProb > 0 ? `AI勝率 ${(mark.winProb * 100).toFixed(1)}%` : "",
      mark.expectedRoi && mark.expectedRoi > 0
        ? `期待値 ${Math.round(mark.expectedRoi)}%`
        : mark.runningStyle || "",
    ].filter(Boolean)
    ctx.textAlign = "left"
    ctx.fillStyle = C.forest
    ctx.font = `700 18px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, metaParts.join("  ·  "), w - (infoX - x) - rightPad), infoX, y + 64)

    const barX = infoX
    const barY = y + 98
    const barW = Math.max(80, w - (infoX - x) - rightPad)
    const barH = 16
    fillRoundRect(ctx, barX, barY, barW, barH, 8, "#ebe9df")
    const scoreFill = Math.max(12, (Math.min(100, mark.score) / 100) * barW)
    const grad = ctx.createLinearGradient(barX, 0, barX + scoreFill, 0)
    grad.addColorStop(0, isTop ? C.goldRich : C.forest)
    grad.addColorStop(1, isTop ? C.gold : "#2d6a4f")
    fillRoundRect(ctx, barX, barY, scoreFill, barH, 8, grad)

    ctx.fillStyle = C.muted
    ctx.font = `600 18px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, mark.reason, barW), barX, y + 124)
    return
  }

  // Instagram 4:5 縦型カードレイアウト
  const infoX = x + pad + 112
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.ink
  ctx.font = `700 31px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, mark.name, 420), infoX, y + 18)

  if (isSpecial) {
    const nameW = Math.min(420, ctx.measureText(mark.name).width)
    drawPill(ctx, "妙味特注", infoX + nameW + 14, y + 19, {
      bg: C.goldSoft,
      fg: C.goldDark,
      border: C.goldRich,
      fontSize: 17,
      padX: 12,
      height: 30,
    })
  }

  // 右上：スコア
  ctx.textAlign = "right"
  ctx.fillStyle = isTop ? C.goldDark : C.forest
  ctx.font = `700 38px ${FONT_SANS}`
  ctx.fillText(String(mark.score), x + w - 26, y + 14)
  ctx.fillStyle = C.muted
  ctx.font = `600 15px ${FONT_SANS}`
  ctx.fillText("AI SCORE", x + w - 26, y + 54)

  // 2行目：騎手・オッズ・AI勝率・期待値
  ctx.textAlign = "left"
  const metaParts = [
    mark.jockey,
    mark.winOdds ? `${mark.winOdds.toFixed(1)}倍${mark.popularity ? `(${mark.popularity}人気)` : ""}` : "",
    mark.winProb && mark.winProb > 0 ? `AI勝率 ${(mark.winProb * 100).toFixed(1)}%` : "",
    mark.expectedRoi && mark.expectedRoi > 0 ? `期待値 ${Math.round(mark.expectedRoi)}%` : "",
  ].filter(Boolean)
  ctx.fillStyle = C.forest
  ctx.font = `700 19px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, metaParts.join("  ·  "), w - 240), infoX, y + 58)

  // 3行目：スコアバー
  const barX = infoX
  const barY = y + 90
  const barW = w - (infoX - x) - 26
  const barH = 16
  fillRoundRect(ctx, barX, barY, barW, barH, 8, "#ebe9df")
  const scoreFill = Math.max(12, (Math.min(100, mark.score) / 100) * barW)
  const grad = ctx.createLinearGradient(barX, 0, barX + scoreFill, 0)
  grad.addColorStop(0, isTop ? C.goldRich : C.forest)
  grad.addColorStop(1, isTop ? C.gold : "#2d6a4f")
  fillRoundRect(ctx, barX, barY, scoreFill, barH, 8, grad)

  // 4行目：根拠
  ctx.fillStyle = C.muted
  ctx.font = `600 18px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, mark.reason, barW), barX, y + 116)
}

function drawIgSlide5AiMarks(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, IG_WIDTH, IG_HEIGHT)
  const padX = 56
  let y = drawLightHeader(ctx, IG_WIDTH, b, "AI PREDICTIONS", "AI推奨6頭 ＆ 総合スコア", 5, 7)

  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillStyle = C.muted
  ctx.font = `600 20px ${FONT_SANS}`
  ctx.fillText("学習済みAI勝率（7割）＋ コース適性・調教・買い条件（3割）による上位6頭", padX, y)
  y += 36

  const marks = b.marks.slice(0, 6)
  const gap = 14
  const cardH = 154
  marks.forEach((mark, idx) => {
    drawScoreRowCard(ctx, mark, padX, y + idx * (cardH + gap), IG_WIDTH - padX * 2, cardH, false)
  })

  drawLightFooter(ctx, IG_WIDTH, IG_HEIGHT, b, 5, 7)
}

function drawIgSlide6HonmeiPlan(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, IG_WIDTH, IG_HEIGHT)
  const padX = 56
  let y = drawLightHeader(ctx, IG_WIDTH, b, "HONMEI & STRATEGY", "◎本命馬 徹底解剖 ＆ 券種プラン", 6, 7)

  // 上段：◎本命馬カード
  const topH = 478
  fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, topH, 24, C.white, C.goldRich, 2.5)
  fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, 12, 6, C.goldRich)

  if (b.honmei) {
    const hm = b.honmei.mark
    // 印＋枠＋馬名
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    ctx.fillStyle = MARK_COLORS["◎"]
    ctx.font = `700 48px ${FONT_SERIF}`
    ctx.fillText("◎", padX + 26, y + 26)
    drawGateBox(ctx, hm.gate, String(hm.number), padX + 86, y + 32, 48, 26)

    ctx.fillStyle = C.forest
    ctx.font = `700 40px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, hm.name, 520), padX + 150, y + 32)

    // 右上：スコアバッジ
    fillRoundRect(ctx, IG_WIDTH - padX - 186, y + 26, 160, 74, 16, C.forest)
    ctx.textAlign = "center"
    ctx.fillStyle = C.gold
    ctx.font = `600 16px ${FONT_SANS}`
    ctx.fillText("総合スコア", IG_WIDTH - padX - 106, y + 36)
    ctx.fillStyle = C.white
    ctx.font = `700 34px ${FONT_SANS}`
    ctx.fillText(`${hm.score}点`, IG_WIDTH - padX - 106, y + 58)

    // サブステータス
    ctx.textAlign = "left"
    const statLine = [
      hm.jockey ? `騎手：${hm.jockey}` : "",
      hm.sire ? `父：${hm.sire}` : "",
      hm.winOdds ? `単勝 ${hm.winOdds.toFixed(1)}倍` : "",
      hm.winProb && hm.winProb > 0 ? `AI勝率 ${(hm.winProb * 100).toFixed(1)}%` : "",
      hm.expectedRoi && hm.expectedRoi > 0 ? `期待値 ${Math.round(hm.expectedRoi)}%` : "",
    ].filter(Boolean)
    ctx.fillStyle = C.muted
    ctx.font = `700 20px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, statLine.join("  /  "), IG_WIDTH - padX * 2 - 220), padX + 30, y + 92)

    // 4大ファクター評価バー（2×2グリッド）
    const gridY = y + 138
    const colGap = 24
    const rowGap = 20
    const cellW = (IG_WIDTH - padX * 2 - 60 - colGap) / 2
    const cellH = 114

    b.honmei.factors.slice(0, 4).forEach((fac, idx) => {
      const col = idx % 2
      const row = Math.floor(idx / 2)
      const fx = padX + 30 + col * (cellW + colGap)
      const fy = gridY + row * (cellH + rowGap)
      fillRoundRect(ctx, fx, fy, cellW, cellH, 16, C.ivory, C.border, 1.5)

      ctx.textAlign = "left"
      ctx.textBaseline = "top"
      ctx.fillStyle = C.forest
      ctx.font = `700 21px ${FONT_SANS}`
      ctx.fillText(fac.label, fx + 18, fy + 14)

      ctx.textAlign = "right"
      ctx.fillStyle = C.goldDark
      ctx.font = `700 24px ${FONT_SANS}`
      ctx.fillText(`${fac.score}点`, fx + cellW - 18, fy + 12)

      // バー
      const bx = fx + 18
      const bw = cellW - 36
      fillRoundRect(ctx, bx, fy + 48, bw, 12, 6, "#e5e3da")
      const fGrad = ctx.createLinearGradient(bx, 0, bx + bw, 0)
      fGrad.addColorStop(0, C.forest)
      fGrad.addColorStop(1, C.goldRich)
      fillRoundRect(ctx, bx, fy + 48, Math.max(8, (Math.min(100, fac.score) / 100) * bw), 12, 6, fGrad)

      // 短い根拠
      ctx.textAlign = "left"
      ctx.fillStyle = C.muted
      ctx.font = `600 16px ${FONT_SANS}`
      const noteLines = wrapLines(ctx, fac.note, bw, 2)
      noteLines.forEach((nl, li) => {
        ctx.fillText(nl, bx, fy + 68 + li * 20)
      })
    })

    // 注目タグ
    let tagX = padX + 30
    const tagY = y + topH - 54
    const tags = [...b.honmei.buyAlerts, ...b.honmei.tags].slice(0, 5)
    for (const tag of tags) {
      ctx.font = `700 18px ${FONT_SANS}`
      const est = ctx.measureText(tag).width + 26
      if (tagX + est > IG_WIDTH - padX - 24) break
      const isBuy = b.honmei.buyAlerts.includes(tag)
      tagX +=
        drawPill(ctx, tag, tagX, tagY, {
          bg: isBuy ? C.profitBg : C.goldSoft,
          fg: isBuy ? C.profit : C.goldDark,
          border: isBuy ? C.profitBorder : C.goldRich,
          fontSize: 18,
          padX: 13,
          height: 34,
        }) + 10
    }
  }

  y += topH + 26

  // 下段：券種別期待回収率 ＋ 買い目プラン
  const botH = IG_HEIGHT - 84 - y
  fillRoundRect(ctx, padX, y, IG_WIDTH - padX * 2, botH, 22, C.white, C.border, 2)

  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.forest
  ctx.font = `700 26px ${FONT_SANS}`
  ctx.fillText("券種別 期待回収率 ＆ おすすめプラン", padX + 28, y + 22)

  const tone = drawStrategyTone(b.strategy.kind)
  ctx.font = `700 19px ${FONT_SANS}`
  const sW = ctx.measureText(b.strategy.label).width + 28
  drawPill(ctx, b.strategy.label, IG_WIDTH - padX - 26 - sW, y + 18, {
    bg: tone.bg,
    fg: tone.fg,
    border: tone.border,
    fontSize: 19,
    padX: 14,
    height: 36,
  })

  // 券種別バー（2列×3行）
  const scale = Math.max(130, ...b.tickets.map((t) => t.roi))
  const tStartY = y + 76
  const colW = (IG_WIDTH - padX * 2 - 56 - 28) / 2
  b.tickets.forEach((ticket, idx) => {
    const col = idx < 3 ? 0 : 1
    const row = idx % 3
    const tx = padX + 28 + col * (colW + 28)
    const ty = tStartY + row * 48
    const hot = ticket.roi >= 100
    const isBest = ticket.name === b.bestTicket

    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillStyle = isBest ? C.goldDark : C.ink
    ctx.font = `700 22px ${FONT_SANS}`
    ctx.fillText(ticket.name, tx, ty + 14)

    const bx = tx + 90
    const bw = colW - 186
    fillRoundRect(ctx, bx, ty + 6, bw, 16, 8, "#ebe9df")
    fillRoundRect(ctx, bx, ty + 6, Math.max(8, (ticket.roi / scale) * bw), 16, 8, hot ? C.profit : "#64748b")
    // 100%ライン
    const line100 = bx + (100 / scale) * bw
    ctx.fillStyle = C.goldRich
    ctx.fillRect(line100, ty + 2, 2.5, 24)

    ctx.textAlign = "right"
    ctx.fillStyle = hot ? C.profit : C.muted
    ctx.font = `700 21px ${FONT_SANS}`
    ctx.fillText(`${ticket.roi.toFixed(1)}%`, tx + colW, ty + 14)
  })

  // 買い目プランボックス
  const planY = tStartY + 158
  const planH = y + botH - planY - 22
  fillRoundRect(ctx, padX + 24, planY, IG_WIDTH - padX * 2 - 48, planH, 16, C.goldSoft, C.goldRich, 1.5)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.goldDark
  ctx.font = `700 21px ${FONT_SANS}`
  ctx.fillText(`中心券種：${b.bestTicket}`, padX + 44, planY + 16)
  ctx.fillStyle = C.ink
  ctx.font = `600 20px ${FONT_SANS}`
  const planLines = wrapLines(ctx, b.plan, IG_WIDTH - padX * 2 - 88, 3)
  planLines.forEach((line, i) => {
    ctx.fillText(line, padX + 44, planY + 48 + i * 28)
  })

  drawLightFooter(ctx, IG_WIDTH, IG_HEIGHT, b, 6, 7)
}

function drawIgSlide7Closing(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawDarkBase(ctx, IG_WIDTH, IG_HEIGHT)
  const padX = 72

  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.gold
  ctx.font = `700 28px ${FONT_SANS}`
  ctx.fillText("SUITEI TURF LAB", IG_WIDTH / 2, 118)

  ctx.fillStyle = C.white
  ctx.font = `700 72px ${FONT_SERIF}`
  ctx.fillText("翠 蹄", IG_WIDTH / 2, 166)

  ctx.fillStyle = C.gold
  ctx.fillRect(IG_WIDTH / 2 - 64, 266, 128, 3)

  ctx.fillStyle = C.softWhite
  ctx.font = `700 36px ${FONT_SANS}`
  ctx.fillText(`${b.raceName} (${b.gradeBadge})`, IG_WIDTH / 2, 304)
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 26px ${FONT_SANS}`
  ctx.fillText("全頭AIスコア・最新馬体重反映データを無料公開中", IG_WIDTH / 2, 358)

  // 3大メリットカード
  const cards = [
    {
      num: "01",
      title: "全頭AIスコア ＆ 期待回収率",
      desc: "学習済みAI勝率とコース適性・調教基準タイムを統合評価。発走10分前に完全確定ロック。",
    },
    {
      num: "02",
      title: "過去5年の騎手・コース詳細分析",
      desc: "枠順・脚質・ローテ・距離変更別の買い条件＆消し条件をワンタップで確認。",
    },
    {
      num: "03",
      title: "重賞専用 予想掲示板 ＆ リアルタイム更新",
      desc: "当日発表の馬体重・馬場クッション値を反映し、みんなの注目馬もチェック可能。",
    },
  ]

  let cy = 446
  cards.forEach((card) => {
    fillRoundRect(ctx, padX, cy, IG_WIDTH - padX * 2, 156, 22, "rgba(255, 255, 255, 0.065)", "rgba(228, 197, 106, 0.3)", 1.5)
    ctx.textAlign = "left"
    ctx.fillStyle = C.gold
    ctx.font = `700 40px ${FONT_SANS}`
    ctx.fillText(card.num, padX + 30, cy + 28)

    ctx.fillStyle = C.white
    ctx.font = `700 28px ${FONT_SANS}`
    ctx.fillText(card.title, padX + 106, cy + 28)

    ctx.fillStyle = C.softWhiteMuted
    ctx.font = `500 21px ${FONT_SANS}`
    const lines = wrapLines(ctx, card.desc, IG_WIDTH - padX * 2 - 136, 2)
    lines.forEach((l, li) => {
      ctx.fillText(l, padX + 106, cy + 74 + li * 30)
    })
    cy += 180
  })

  // URLボックス
  const urlY = cy + 26
  fillRoundRect(ctx, padX + 40, urlY, IG_WIDTH - (padX + 40) * 2, 114, 20, C.gold)
  ctx.textAlign = "center"
  ctx.fillStyle = C.darkGreen
  ctx.font = `700 22px ${FONT_SANS}`
  ctx.fillText("プロフィールのリンクまたは検索「翠蹄 競馬」から", IG_WIDTH / 2, urlY + 22)
  ctx.font = `700 34px ${FONT_SANS}`
  ctx.fillText("suitei-keiba-app.vercel.app", IG_WIDTH / 2, urlY + 58)

  // 保存誘導フッター＆オッズ注記
  ctx.fillStyle = C.softWhite
  ctx.font = `700 25px ${FONT_SANS}`
  ctx.fillText("発走前の確認用に保存できます", IG_WIDTH / 2, IG_HEIGHT - 134)
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 17px ${FONT_SANS}`
  ctx.fillText(IMAGE_ODDS_NOTE, IG_WIDTH / 2, IG_HEIGHT - 92)
  ctx.font = `600 19px ${FONT_SANS}`
  ctx.fillText("7 / 7", IG_WIDTH / 2, IG_HEIGHT - 58)
}

// =============================================================================
// X (Twitter) 3:4 (1080 x 1440) 全4枚
// =============================================================================

function drawXSlide1Cover(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawDarkBase(ctx, X_WIDTH, X_HEIGHT)
  const padX = 56
  const contentW = X_WIDTH - padX * 2

  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillStyle = C.gold
  ctx.font = `700 22px ${FONT_SANS}`
  ctx.fillText("SUITEI TURF LAB  ·  GRADED STAKES AI REPORT", padX, 48)

  ctx.textAlign = "right"
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 20px ${FONT_SANS}`
  ctx.fillText(`${b.lockLabel}   |   1 / 4`, X_WIDTH - padX, 50)

  ctx.textAlign = "left"
  const bw = drawPill(ctx, b.gradeBadge, padX, 104, {
    bg: C.gold,
    fg: C.darkGreen,
    fontSize: 28,
    padX: 22,
    height: 48,
  })
  ctx.fillStyle = C.softWhite
  ctx.font = `700 26px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, `${b.dateLabel}  ${b.venue}${b.raceNo}R`, contentW - bw - 28), padX + bw + 16, 114)

  ctx.fillStyle = C.white
  ctx.font = `700 60px ${FONT_SERIF}`
  const nameLines = wrapLines(ctx, b.raceName, contentW, 2)
  let ny = 176
  for (const line of nameLines) {
    ctx.fillText(line, padX, ny)
    ny += 72
  }

  ctx.fillStyle = C.gold
  ctx.font = `700 26px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, b.courseDetail, contentW), padX, ny + 6)
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 22px ${FONT_SANS}`
  ctx.fillText(
    truncateText(ctx, `${b.trackSummary}${b.postTime ? `  /  発走 ${b.postTime}` : ""}`, contentW),
    padX,
    ny + 44
  )

  const footTop = X_HEIGHT - 128
  const panelH = 500
  let panelY = ny + 92
  const minCardH = 292
  if (footTop - 18 - (panelY + panelH) < minCardH) {
    panelY = Math.max(ny + 78, footTop - 18 - minCardH - panelH)
  }
  fillRoundRect(
    ctx,
    padX,
    panelY,
    contentW,
    panelH,
    26,
    "rgba(255,255,255,0.055)",
    "rgba(228,197,106,0.35)",
    2
  )

  ctx.textAlign = "center"
  ctx.fillStyle = C.gold
  ctx.font = `700 24px ${FONT_SANS}`
  ctx.fillText("AI 波乱度スピードメーター", X_WIDTH / 2, panelY + 22)

  drawChaosSpeedometer(ctx, X_WIDTH / 2, panelY + 300, 198, b.chaos.meterValue, b.chaos.level, b.chaos.upsetTier)

  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 20px ${FONT_SANS}`
  const extraLine =
    b.chaos.courseFavWinRate !== null
      ? `過去同条件 1番人気勝率 ${b.chaos.courseFavWinRate.toFixed(1)}%`
      : diagnosisCommentShort(b.chaos.comment)
  ctx.fillText(truncateText(ctx, extraLine, contentW - 48), X_WIDTH / 2, panelY + panelH - 44)

  const cardY = panelY + panelH + 18
  const cardH = footTop - 16 - cardY
  fillRoundRect(ctx, padX, cardY, contentW, cardH, 22, "rgba(255,255,255,0.065)", "rgba(228,197,106,0.32)", 1.5)

  const tone = drawStrategyTone(b.strategy.kind)
  ctx.textAlign = "left"
  const sw = drawPill(ctx, `勝負度：${b.strategy.label}`, padX + 24, cardY + 22, {
    bg: tone.bg,
    fg: tone.fg,
    border: tone.border,
    fontSize: 20,
    padX: 16,
    height: 40,
  })
  if (b.chaos.probFav1Loses !== null) {
    const pill2 = `1人気敗退予測 ${(b.chaos.probFav1Loses * 100).toFixed(0)}%`
    ctx.font = `700 20px ${FONT_SANS}`
    const pill2w = ctx.measureText(pill2).width + 32
    if (padX + 24 + sw + 12 + pill2w < padX + contentW - 24) {
      drawPill(ctx, pill2, padX + 24 + sw + 12, cardY + 22, {
        bg: "rgba(255,255,255,0.12)",
        fg: C.softWhite,
        border: "rgba(228,197,106,0.4)",
        fontSize: 20,
        padX: 14,
        height: 40,
      })
    }
  }

  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.softWhite
  ctx.font = `600 22px ${FONT_SANS}`
  const sumLines = wrapLines(ctx, b.strategy.summary, contentW - 48, 2)
  sumLines.forEach((line, i) => {
    ctx.fillText(line, padX + 24, cardY + 78 + i * 32)
  })

  const trendY = cardY + 156
  if (trendY + 112 < cardY + cardH) {
    ctx.fillStyle = "rgba(228,197,106,0.28)"
    ctx.fillRect(padX + 24, trendY, contentW - 48, 1.5)
    ctx.fillStyle = C.gold
    ctx.font = `700 20px ${FONT_SANS}`
    ctx.fillText(`コース傾向（${b.courseTrends.spanLabel}）`, padX + 24, trendY + 16)
    ctx.fillStyle = C.softWhite
    ctx.font = `700 24px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, `有利脚質：${b.courseTrends.bestStyleLabel}`, contentW - 48), padX + 24, trendY + 52)
    ctx.fillText(truncateText(ctx, `好走枠：${b.courseTrends.bestGateLabel}`, contentW - 48), padX + 24, trendY + 88)
  }

  ctx.fillStyle = "rgba(228,197,106,0.35)"
  ctx.fillRect(padX, footTop, contentW, 1.5)
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillStyle = C.gold
  ctx.font = `700 22px ${FONT_SANS}`
  ctx.fillText("翠蹄 - SUITEI TURF LAB", padX, footTop + 26)
  ctx.textAlign = "right"
  ctx.fillStyle = C.softWhite
  ctx.font = `700 20px ${FONT_SANS}`
  ctx.fillText("1 / 4", X_WIDTH - padX, footTop + 26)

  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 18px ${FONT_SANS}`
  ctx.fillText("suitei-keiba-app.vercel.app", X_WIDTH / 2, footTop + 46)
  ctx.font = `600 16px ${FONT_SANS}`
  ctx.fillText(IMAGE_ODDS_NOTE, X_WIDTH / 2, footTop + 72)
}

function drawXSlide2EliminationDanger(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, X_WIDTH, X_HEIGHT)
  const padX = 56
  const y = drawLightHeader(ctx, X_WIDTH, b, "ELIMINATION & RISK", "コース消去データ ＆ 低回収危険馬", 2, 4, false)
  const contentW = X_WIDTH - padX * 2
  const bottom = X_HEIGHT - 76
  const sectionGap = 16
  const avail = Math.max(480, bottom - y - sectionGap)
  const elimH = Math.round(avail * 0.48)
  const dangerTop = y + elimH + sectionGap
  const dangerH = bottom - dangerTop

  fillRoundRect(ctx, padX, y, contentW, elimH, 20, C.white, C.border, 2)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.forest
  ctx.font = `700 26px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, `コース消去データ（${b.courseTrends.spanLabel}）`, contentW * 0.52), padX + 22, y + 18)
  ctx.textAlign = "right"
  ctx.fillStyle = C.muted
  ctx.font = `600 16px ${FONT_SANS}`
  ctx.fillText(truncateText(ctx, "単回収60%未満・複回収80%未満", contentW * 0.4), padX + contentW - 22, y + 24)
  ctx.textAlign = "left"

  const elims = b.courseTrends.eliminations.slice(0, 4)
  const elimInnerTop = y + 64
  const elimInnerH = elimH - 80
  if (elims.length === 0) {
    ctx.fillStyle = C.muted
    ctx.font = `700 26px ${FONT_SANS}`
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText("顕著なコース消去条件なし", padX + contentW / 2, y + elimH / 2 + 10)
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
  } else {
    const eGap = 10
    const eH = Math.min(168, Math.floor((elimInnerH - eGap * (elims.length - 1)) / elims.length))
    elims.forEach((item, idx) => {
      const ey = elimInnerTop + idx * (eH + eGap)
      fillRoundRect(ctx, padX + 16, ey, contentW - 32, eH, 14, "#fdfafa", C.dangerBorder, 1.5)
      fillRoundRect(ctx, padX + 16, ey, 8, eH, 4, C.danger)

      const pillW = drawPill(ctx, `消去${idx + 1}`, padX + 36, ey + 12, {
        bg: C.dangerBg,
        fg: C.danger,
        border: C.dangerBorder,
        fontSize: 16,
        padX: 12,
        height: 30,
      })
      ctx.textAlign = "left"
      ctx.textBaseline = "middle"
      ctx.fillStyle = C.muted
      ctx.font = `700 18px ${FONT_SANS}`
      ctx.fillText(truncateText(ctx, item.axis, Math.max(80, contentW - pillW - 140)), padX + 36 + pillW + 12, ey + 27)

      ctx.textBaseline = "top"
      ctx.fillStyle = C.ink
      ctx.font = `700 26px ${FONT_SANS}`
      ctx.fillText(truncateText(ctx, item.label, contentW - 430), padX + 36, ey + 52)

      ctx.textAlign = "right"
      ctx.fillStyle = C.danger
      ctx.font = `700 18px ${FONT_SANS}`
      const statText = `複勝${item.showRate.toFixed(1)}%  単${Math.round(item.winRoi)}% 複${Math.round(item.placeRoi)}%`
      ctx.fillText(truncateText(ctx, statText, 300), padX + contentW - 36, ey + 56)
      ctx.textAlign = "left"

      const matchedText =
        item.matchedHorses.length > 0
          ? "該当：" +
            item.matchedHorses
              .slice(0, 4)
              .map((h) => `${h.number}番${h.name}`)
              .join(" / ") +
            (item.matchedHorses.length > 4 ? ` 他${item.matchedHorses.length - 4}` : "")
          : "今回該当馬なし"
      ctx.fillStyle = item.matchedHorses.length > 0 ? C.danger : C.profit
      ctx.font = `700 18px ${FONT_SANS}`
      ctx.fillText(truncateText(ctx, matchedText, contentW - 72), padX + 36, ey + Math.max(90, eH - 32))
    })
  }

  fillRoundRect(ctx, padX, dangerTop, contentW, dangerH, 20, C.white, C.dangerBorder, 2)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.danger
  ctx.font = `700 26px ${FONT_SANS}`
  ctx.fillText("低回収条件の危険馬", padX + 22, dangerTop + 18)
  ctx.textAlign = "right"
  ctx.fillStyle = C.muted
  ctx.font = `600 16px ${FONT_SANS}`
  ctx.fillText(
    truncateText(ctx, "回収50%以下が3項目以上、または危険人気馬", contentW * 0.56),
    padX + contentW - 22,
    dangerTop + 24
  )
  ctx.textAlign = "left"

  const dangers = b.dangerHorses.length > 0 ? b.dangerHorses.slice(0, 4) : b.cautionHorses.slice(0, 4)
  if (dangers.length === 0) {
    ctx.textAlign = "center"
    ctx.fillStyle = C.profit
    ctx.font = `700 28px ${FONT_SANS}`
    ctx.fillText("該当する危険馬なし", padX + contentW / 2, dangerTop + dangerH / 2 - 16)
    ctx.fillStyle = C.forest
    ctx.font = `600 20px ${FONT_SANS}`
    ctx.fillText("極端な割引条件に当てはまる馬は見当たりません", padX + contentW / 2, dangerTop + dangerH / 2 + 24)
    ctx.textAlign = "left"
  } else {
    const dGap = 10
    const dInnerTop = dangerTop + 64
    const dInnerH = dangerH - 80
    const dH = Math.min(176, Math.floor((dInnerH - dGap * (dangers.length - 1)) / dangers.length))
    dangers.forEach((horse, idx) => {
      drawDangerHorseCard(ctx, horse, padX + 16, dInnerTop + idx * (dH + dGap), contentW - 32, dH, dH < 148)
    })
  }

  drawLightFooter(ctx, X_WIDTH, X_HEIGHT, b, 2, 4, false)
}

function drawXSlide3AiMarks(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, X_WIDTH, X_HEIGHT)
  const padX = 56
  let y = drawLightHeader(ctx, X_WIDTH, b, "AI TOP 6 PICKS", "AI推奨6頭（◎○▲☆△×）＆ 総合スコアバー", 3, 4, false)

  ctx.textBaseline = "top"
  ctx.textAlign = "left"
  ctx.fillStyle = C.muted
  ctx.font = `600 20px ${FONT_SANS}`
  ctx.fillText(
    truncateText(ctx, "学習済みAI勝率（7割）＋ コース適性・調教・買い条件（3割）の総合評価トップ6", X_WIDTH - padX * 2),
    padX,
    y
  )
  y += 36

  const marks = b.marks.slice(0, 6)
  const bottom = X_HEIGHT - 78
  const gap = 12
  const count = Math.max(marks.length, 1)
  const rowH = Math.min(176, Math.floor((bottom - y - gap * (count - 1)) / count))
  marks.forEach((mark, idx) => {
    drawScoreRowCard(ctx, mark, padX, y + idx * (rowH + gap), X_WIDTH - padX * 2, rowH, true)
  })

  drawLightFooter(ctx, X_WIDTH, X_HEIGHT, b, 3, 4, false)
}

function drawXSlide4HonmeiCta(ctx: CanvasRenderingContext2D, b: GradedSnsBundle) {
  drawLightBase(ctx, X_WIDTH, X_HEIGHT)
  const padX = 56
  const y = drawLightHeader(ctx, X_WIDTH, b, "HONMEI & APP", "◎本命馬の評価根拠 ＆ おすすめ戦略", 4, 4, false)
  const contentW = X_WIDTH - padX * 2
  const bottom = X_HEIGHT - 78

  const headBlock = 116
  const fh = 118
  const fGap = 14
  const noteH = 120
  const honmeiH = headBlock + (fh + fGap) * 2 + noteH + 16

  if (b.honmei) {
    const hm = b.honmei.mark
    fillRoundRect(ctx, padX, y, contentW, honmeiH, 22, C.white, C.goldRich, 2.5)
    fillRoundRect(ctx, padX, y, contentW, 10, 5, C.goldRich)

    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    ctx.fillStyle = MARK_COLORS["◎"]
    ctx.font = `700 46px ${FONT_SERIF}`
    ctx.fillText("◎", padX + 24, y + 24)
    drawGateBox(ctx, hm.gate, String(hm.number), padX + 82, y + 28, 46, 24)

    ctx.fillStyle = C.forest
    ctx.font = `700 36px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, hm.name, contentW - 340), padX + 144, y + 30)

    fillRoundRect(ctx, padX + contentW - 168, y + 22, 146, 64, 14, C.forest)
    ctx.textAlign = "center"
    ctx.fillStyle = C.gold
    ctx.font = `600 14px ${FONT_SANS}`
    ctx.fillText("AI SCORE", padX + contentW - 95, y + 30)
    ctx.fillStyle = C.white
    ctx.font = `700 28px ${FONT_SANS}`
    ctx.fillText(`${hm.score}点`, padX + contentW - 95, y + 50)

    const sub = [
      hm.jockey,
      hm.sire ? `父:${hm.sire}` : "",
      hm.winOdds ? `${hm.winOdds.toFixed(1)}倍` : "",
      hm.winProb && hm.winProb > 0 ? `AI勝率 ${(hm.winProb * 100).toFixed(1)}%` : "",
      hm.expectedRoi && hm.expectedRoi > 0 ? `期待値 ${Math.round(hm.expectedRoi)}%` : "",
    ].filter(Boolean)
    ctx.textAlign = "left"
    ctx.fillStyle = C.muted
    ctx.font = `700 18px ${FONT_SANS}`
    ctx.fillText(truncateText(ctx, sub.join("  ·  "), contentW - 48), padX + 24, y + 96)

    const fy0 = y + headBlock
    const fw = (contentW - 48 - fGap) / 2
    b.honmei.factors.slice(0, 4).forEach((fac, idx) => {
      const col = idx % 2
      const row = Math.floor(idx / 2)
      const fx = padX + 24 + col * (fw + fGap)
      const fy = fy0 + row * (fh + fGap)
      fillRoundRect(ctx, fx, fy, fw, fh, 14, C.ivory, C.border, 1.5)

      ctx.textAlign = "left"
      ctx.fillStyle = C.forest
      ctx.font = `700 20px ${FONT_SANS}`
      ctx.fillText(truncateText(ctx, fac.label, fw - 120), fx + 16, fy + 12)

      ctx.textAlign = "right"
      ctx.fillStyle = C.goldDark
      ctx.font = `700 22px ${FONT_SANS}`
      ctx.fillText(`${fac.score}点`, fx + fw - 16, fy + 10)

      const bx = fx + 16
      const barW = fw - 32
      fillRoundRect(ctx, bx, fy + 44, barW, 12, 6, "#e5e3da")
      fillRoundRect(ctx, bx, fy + 44, Math.max(8, (Math.min(100, fac.score) / 100) * barW), 12, 6, C.forest)

      ctx.textAlign = "left"
      ctx.fillStyle = C.muted
      ctx.font = `600 16px ${FONT_SANS}`
      wrapLines(ctx, fac.note, barW, 2).forEach((line, li) => {
        ctx.fillText(line, bx, fy + 66 + li * 22)
      })
    })

    const noteY = fy0 + (fh + fGap) * 2 + 4
    fillRoundRect(ctx, padX + 24, noteY, contentW - 48, noteH, 14, C.goldSoft, C.goldRich, 1.5)
    ctx.textAlign = "left"
    ctx.fillStyle = C.goldDark
    ctx.font = `700 18px ${FONT_SANS}`
    ctx.fillText("AI分析見解", padX + 40, noteY + 12)
    ctx.fillStyle = C.ink
    ctx.font = `600 18px ${FONT_SANS}`
    wrapLines(ctx, b.commentary, contentW - 88, 3).forEach((line, li) => {
      ctx.fillText(line, padX + 40, noteY + 40 + li * 24)
    })
  }

  const afterHonmei = b.honmei ? y + honmeiH + 16 : y
  const planH = 196
  const ctaY = afterHonmei + planH + 16
  const ctaH = Math.max(180, bottom - ctaY)

  fillRoundRect(ctx, padX, afterHonmei, contentW, planH, 20, C.white, C.border, 2)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.fillStyle = C.forest
  ctx.font = `700 24px ${FONT_SANS}`
  ctx.fillText("おすすめ券種 ＆ 買い目プラン", padX + 24, afterHonmei + 16)

  const tone = drawStrategyTone(b.strategy.kind)
  let pillLabel = `中心：${b.bestTicket}  /  ${b.strategy.shortLabel}`
  ctx.font = `700 18px ${FONT_SANS}`
  const maxPill = contentW - 72
  if (ctx.measureText(pillLabel).width + 28 > maxPill) {
    pillLabel = truncateText(ctx, pillLabel, maxPill - 28)
  }
  drawPill(ctx, pillLabel, padX + 24, afterHonmei + 54, {
    bg: tone.bg,
    fg: tone.fg,
    border: tone.border,
    fontSize: 18,
    padX: 14,
    height: 36,
  })

  ctx.fillStyle = C.ink
  ctx.font = `600 20px ${FONT_SANS}`
  wrapLines(ctx, b.plan, contentW - 48, 3).forEach((line, li) => {
    ctx.fillText(line, padX + 24, afterHonmei + 104 + li * 28)
  })

  const ctaGrad = ctx.createLinearGradient(padX, ctaY, padX + contentW, ctaY + ctaH)
  ctaGrad.addColorStop(0, "#19483b")
  ctaGrad.addColorStop(1, "#0d261f")
  fillRoundRect(ctx, padX, ctaY, contentW, ctaH, 22, ctaGrad, C.gold, 2)

  const blockH = 236
  const ctaMid = ctaY + Math.max(12, Math.floor((ctaH - blockH) / 2))
  ctx.textAlign = "center"
  ctx.fillStyle = C.gold
  ctx.font = `700 20px ${FONT_SANS}`
  ctx.fillText("SUITEI TURF LAB", X_WIDTH / 2, ctaMid + 8)
  ctx.fillStyle = C.white
  ctx.font = `700 36px ${FONT_SERIF}`
  ctx.fillText("全頭スコア・重賞掲示板", X_WIDTH / 2, ctaMid + 42)
  ctx.fillStyle = C.softWhiteMuted
  ctx.font = `600 20px ${FONT_SANS}`
  ctx.fillText("発走10分前の最終確定データまで", X_WIDTH / 2, ctaMid + 96)
  ctx.fillText("数値の内訳は『翠蹄』で公開しています", X_WIDTH / 2, ctaMid + 128)

  const urlW = Math.min(640, contentW - 80)
  fillRoundRect(ctx, X_WIDTH / 2 - urlW / 2, ctaMid + 168, urlW, 52, 26, C.gold)
  ctx.fillStyle = C.darkGreen
  ctx.font = `700 24px ${FONT_SANS}`
  ctx.textBaseline = "middle"
  ctx.fillText("suitei-keiba-app.vercel.app", X_WIDTH / 2, ctaMid + 194)
  ctx.textBaseline = "top"
  ctx.fillStyle = C.softWhite
  ctx.font = `600 16px ${FONT_SANS}`
  ctx.fillText("詳細な数値はサイトで確認できます", X_WIDTH / 2, ctaMid + 230)

  drawLightFooter(ctx, X_WIDTH, X_HEIGHT, b, 4, 4, false)
}

function diagnosisCommentShort(comment: string) {
  return comment.split("・").slice(0, 2).join(" / ")
}

function renderToDataUrl(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): string {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) return ""
  draw(ctx)
  return canvas.toDataURL("image/png")
}

function safeFileSlug(bundle: GradedSnsBundle) {
  const cleanName = bundle.raceName.replace(/[^\w\u3040-\u30ff\u4e00-\u9faf-]+/g, "").slice(0, 20) || `R${bundle.raceNo}`
  return `${bundle.fileDate || "race"}-${cleanName}`
}

export function renderInstagramSlides(bundle: GradedSnsBundle): RenderedSnsSlide[] {
  const slug = safeFileSlug(bundle)
  const specs: Array<{
    id: string
    title: string
    subtitle: string
    draw: (ctx: CanvasRenderingContext2D) => void
  }> = [
    {
      id: "ig-1",
      title: "1. 表紙＆波乱度メーター",
      subtitle: "スピードメーター風ゲージ・勝負度KPI",
      draw: (ctx) => drawIgSlide1Cover(ctx, bundle),
    },
    {
      id: "ig-2",
      title: "2. 脚質別・枠順別トレンド",
      subtitle: "過去5年の横棒グラフ分析",
      draw: (ctx) => drawIgSlide2CourseTrends(ctx, bundle),
    },
    {
      id: "ig-3",
      title: "3. コース消去データ",
      subtitle: "割引条件＆今回該当馬クロスチェック",
      draw: (ctx) => drawIgSlide3Elimination(ctx, bundle),
    },
    {
      id: "ig-4",
      title: "4. 低回収・危険馬リスト",
      subtitle: "7項目中3つ以上該当・危険人気馬",
      draw: (ctx) => drawIgSlide4DangerHorses(ctx, bundle),
    },
    {
      id: "ig-5",
      title: "5. AI推奨6頭＆スコアバー",
      subtitle: "◎○▲☆△× 総合スコア・勝率・期待値",
      draw: (ctx) => drawIgSlide5AiMarks(ctx, bundle),
    },
    {
      id: "ig-6",
      title: "6. ◎本命解剖＆券種プラン",
      subtitle: "4大ファクター評価＆期待回収率バー",
      draw: (ctx) => drawIgSlide6HonmeiPlan(ctx, bundle),
    },
    {
      id: "ig-7",
      title: "7. 締めカード（アプリ誘導）",
      subtitle: "翠蹄 無料公開・保存誘導CTA",
      draw: (ctx) => drawIgSlide7Closing(ctx, bundle),
    },
  ]

  return specs.map((spec, idx) => ({
    id: spec.id,
    index: idx + 1,
    title: spec.title,
    subtitle: spec.subtitle,
    filename: `suitei-ig-${slug}-${String(idx + 1).padStart(2, "0")}.png`,
    width: IG_WIDTH,
    height: IG_HEIGHT,
    dataUrl: renderToDataUrl(IG_WIDTH, IG_HEIGHT, spec.draw),
  }))
}

export function renderXSlides(bundle: GradedSnsBundle): RenderedSnsSlide[] {
  const slug = safeFileSlug(bundle)
  const specs: Array<{
    id: string
    title: string
    subtitle: string
    draw: (ctx: CanvasRenderingContext2D) => void
  }> = [
    {
      id: "x-1",
      title: "1枚目：表紙＆波乱度メーター",
      subtitle: "3:4 表紙・勝負度・コース有利傾向",
      draw: (ctx) => drawXSlide1Cover(ctx, bundle),
    },
    {
      id: "x-2",
      title: "2枚目：消去データ＆危険馬",
      subtitle: "過去5年消し条件・低回収危険馬リスト",
      draw: (ctx) => drawXSlide2EliminationDanger(ctx, bundle),
    },
    {
      id: "x-3",
      title: "3枚目：AI推奨6頭＆スコアバー",
      subtitle: "◎○▲☆△× 縦型スコア比較",
      draw: (ctx) => drawXSlide3AiMarks(ctx, bundle),
    },
    {
      id: "x-4",
      title: "4枚目：本命根拠＆アプリ誘導",
      subtitle: "◎4大評価・おすすめ券種・翠蹄CTA",
      draw: (ctx) => drawXSlide4HonmeiCta(ctx, bundle),
    },
  ]

  return specs.map((spec, idx) => ({
    id: spec.id,
    index: idx + 1,
    title: spec.title,
    subtitle: spec.subtitle,
    filename: `suitei-x-${slug}-${String(idx + 1).padStart(2, "0")}.png`,
    width: X_WIDTH,
    height: X_HEIGHT,
    dataUrl: renderToDataUrl(X_WIDTH, X_HEIGHT, spec.draw),
  }))
}
