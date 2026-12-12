/** 出馬表の表示用。期待値の計算式や印の選出は変えない。 */

export function overpopularNotice(input: {
  scratched: boolean
  popularity: number
  hasPopularity: boolean
  expectedRoi: number | null
  lowRoi: boolean
}): { detail: string } | null {
  if (input.scratched || !input.hasPopularity) return null
  if (!Number.isFinite(input.popularity) || input.popularity < 1 || input.popularity > 3) return null
  const roiHit =
    input.expectedRoi !== null && Number.isFinite(input.expectedRoi) && input.expectedRoi < 60
  if (!roiHit && !input.lowRoi) return null
  const bits: string[] = []
  if (roiHit && input.expectedRoi !== null) bits.push(`期待回収率${Math.round(input.expectedRoi)}%（60%未満）`)
  if (input.lowRoi) bits.push("低回収条件に該当")
  return { detail: `${input.popularity}番人気ですが、${bits.join("、")}です。` }
}
