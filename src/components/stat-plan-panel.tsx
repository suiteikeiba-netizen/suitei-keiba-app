import { resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { cn } from "@/lib/utils"

export function StatPlanPanel({
  board,
  loading = false,
  gradeLabel = null,
}: {
  board: StatBoard | null
  loading?: boolean
  gradeLabel?: string | null
}) {
  if (!board) {
    return (
      <section
        aria-label="おすすめ買い目プラン"
        className="rounded-2xl border border-[#E2E8E4] bg-white px-3.5 py-4 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5"
      >
        <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3.5 py-3">
          <p className="text-xs font-bold tracking-[0.04em] text-[#975A16]">【おすすめ買い目プラン】</p>
          <p className="mt-1.5 text-sm leading-6 text-[#4A5568]">
            {loading ? "波乱スイッチ・買い目プランを判定中…" : "買い目プランの取得待ちです。"}
          </p>
        </div>
      </section>
    )
  }

  const selected = resolveStatPlanSelection(board)
  const isKenkonHit = selected.mode === "kenkon"
  const isKenkonPass = selected.mode === "kenkon-pass"
  const isUpset = isKenkonHit || isKenkonPass
  const isGraded = selected.mode === "graded"

  const headingTitle = isKenkonHit
    ? "【乾坤一擲プラン（穴馬狙い・3区分統計対象）】"
    : isKenkonPass
      ? "【乾坤一擲対象レース・買い目見送り（穴馬条件未達）】"
      : isGraded
        ? "【重賞専用プラン（3区分統計対象）】"
        : "【AI推奨・最適買い目プラン（3区分統計対象）】"

  return (
    <section
      aria-label="おすすめ買い目プラン"
      className="rounded-2xl border border-[#E2E8E4] bg-white px-3.5 py-4 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5"
    >
      <div
        className={cn(
          "overflow-hidden rounded-xl border",
          isUpset
            ? "border-2 border-[#B7791F] bg-gradient-to-br from-[#FEF2F2] via-[#FDF6E7] to-[#FEF3C7]"
            : isGraded
              ? "border-[#1B4332]/40 bg-[#F4F8F5]"
              : "border-[#B7791F]/30 bg-[#F8F9F6]",
        )}
      >
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5",
            isUpset
              ? "border-b border-[#B7791F]/40 bg-[#991B1B] text-[#FEF3C7]"
              : isGraded
                ? "border-b border-[#1B4332]/20 bg-[#1B4332] text-[#FEF3C7]"
                : "border-b border-[#E2E8E4] bg-[#FDF6E7] text-[#975A16]",
          )}
        >
          <p className="text-xs leading-snug font-bold tracking-[0.04em] sm:text-sm">{headingTitle}</p>
          {isGraded && gradeLabel ? (
            <span className="shrink-0 rounded border border-[#FEF3C7]/45 bg-white/10 px-2 py-0.5 text-[11px] leading-none font-bold text-[#FEF3C7]">
              {gradeLabel}
            </span>
          ) : null}
          {isKenkonHit ? (
            <span className="shrink-0 rounded border border-[#FDE68A]/70 bg-[#7F1D1D] px-2 py-0.5 text-[11px] leading-none font-bold text-[#FEF3C7]">
              乾坤一擲区分
            </span>
          ) : null}
          {isKenkonPass ? (
            <span className="shrink-0 rounded border border-[#FDE68A]/70 bg-[#7F1D1D] px-2 py-0.5 text-[11px] leading-none font-bold text-[#FEF3C7]">
              波乱スイッチON・見送り
            </span>
          ) : null}
        </div>

        <div className="px-3.5 py-3">
          {isKenkonHit ? (
            <p className="inline-flex items-center rounded-md border border-[#991B1B]/30 bg-[#FEF2F2] px-2.5 py-1 text-xs font-bold text-[#991B1B]">
              この買い目は「乾坤一擲」区分の買い目です
            </p>
          ) : null}

          {isUpset && selected.upsetReasons.length > 0 ? (
            <p className={cn("text-xs leading-5 font-bold text-[#7F1D1D]", isKenkonHit && "mt-2")}>
              波乱スイッチON根拠：{selected.upsetReasons.join(" ／ ")}
            </p>
          ) : null}

          {isKenkonPass ? (
            <p className="mt-1.5 text-sm leading-6 font-medium text-[#1A202C]">
              波乱スイッチはONだが、単勝10〜99.9倍かつ実測根拠バッジを持つ狙い穴馬が不在のため、統計上も買い目見送りとなります。
            </p>
          ) : selected.plan.summary ? (
            <p className="mt-1.5 text-sm leading-6 text-[#1A202C]">{selected.plan.summary}</p>
          ) : null}

          {selected.plan.active ? (
            <ul className="mt-2.5 space-y-1.5">
              {selected.plan.lines.map((line) => (
                <li
                  key={line}
                  className={cn(
                    "text-sm leading-6 font-bold",
                    isKenkonHit ? "text-[#7F1D1D]" : "text-[#1B4332]",
                  )}
                >
                  {line}
                </li>
              ))}
            </ul>
          ) : null}

          {board.baseline.value !== null ? (
            <p
              className="mt-2.5 border-t border-[#E2E8E4]/80 pt-1.5 text-[11px] leading-5 text-[#4A5568]"
              title={board.baseline.label}
            >
              基準指数：{board.baseline.value}（{board.baseline.label}）
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}
