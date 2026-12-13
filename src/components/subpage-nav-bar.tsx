"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { cn } from "@/lib/utils"

type SubpageNavBarProps = {
  /** 左側の「＜ 戻る」を押したときの独自処理。未指定なら直前ページ（同一サイト内）またはトップへ戻る。 */
  onBack?: () => void
  /** 右側の「出走表」を押したときの独自処理。未指定なら /?view=card へ移動。 */
  onOpenCard?: () => void
  /** 右側の「注目馬10選」を押したときの独自処理。指定時のみボタン表示。 */
  onOpenTop10?: () => void
  /** 右側の「トップ」を押したときの独自処理。未指定なら / へ移動。 */
  onOpenTop?: () => void
  /** 現在の画面名（任意・スマホ幅ではコンパクトに表示） */
  title?: string
  /** 見た目テーマ（dark: データラボ・注目馬10選向け、blog: ブログ向け） */
  theme?: "dark" | "blog"
  /** 「出走表」ボタンをハイライトするかどうか */
  cardActive?: boolean
  /** 「注目馬10選」ボタンをハイライトするかどうか */
  top10Active?: boolean
}

export function SubpageNavBar({
  onBack,
  onOpenCard,
  onOpenTop10,
  onOpenTop,
  title,
  theme = "dark",
  cardActive = false,
  top10Active = false,
}: SubpageNavBarProps) {
  const router = useRouter()
  const isBlog = theme === "blog"

  function handleBack() {
    if (onBack) {
      onBack()
      return
    }
    if (typeof window !== "undefined") {
      const sameOriginReferrer =
        Boolean(document.referrer) && document.referrer.startsWith(window.location.origin)
      if (sameOriginReferrer && window.history.length > 1) {
        router.back()
        return
      }
    }
    router.push("/")
  }

  const barClass = isBlog
    ? "sticky top-0 z-40 w-full border-b border-[#0B281E]/15 bg-[#f2fbf9]/95 text-[#0B281E] shadow-xs backdrop-blur-md"
    : "sticky top-0 z-40 w-full border-b border-[#E2E8E4] bg-white/95 text-[#1A202C] shadow-[0_2px_10px_rgba(27,67,50,0.06)] backdrop-blur-md"

  const backClass = isBlog
    ? "inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[#14532D]/30 bg-white px-3 py-1 text-xs font-bold text-[#14532D] transition-colors hover:bg-[#e6f7f1] active:translate-y-px sm:text-sm"
    : "inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[#1B4332]/25 bg-[#F4F6F3] px-3 py-1 text-xs font-bold text-[#1B4332] transition-colors hover:bg-[#E8F1EC] active:translate-y-px sm:text-sm"

  const navBtnClass = (active: boolean) =>
    isBlog
      ? cn(
          "inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded-full border px-2.5 py-1 text-xs font-bold whitespace-nowrap transition-colors active:translate-y-px",
          active
            ? "border-[#14532D] bg-[#14532D] text-white"
            : "border-[#0B281E]/20 bg-white/90 text-[#14532D] hover:bg-[#e6f7f1]"
        )
      : cn(
          "inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded-full border px-2.5 py-1 text-xs font-bold whitespace-nowrap transition-colors active:translate-y-px",
          active
            ? "border-[#1B4332] bg-[#1B4332] text-white"
            : "border-[#DCE4DE] bg-white text-[#1B4332] hover:border-[#1B4332]/40 hover:bg-[#F4F6F3]"
        )

  return (
    <nav
      aria-label="戻る・画面移動バー"
      data-subpage-nav
      className={barClass}
    >
      <div
        className={cn(
          "mx-auto flex h-11 w-full items-center justify-between gap-2 px-3 sm:px-6",
          isBlog ? "max-w-5xl" : "max-w-7xl lg:px-8"
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={handleBack}
            className={backClass}
          >
            ＜ 戻る
          </button>
          {title ? (
            <span
              className={cn(
                "truncate text-[11px] font-medium sm:text-xs",
                isBlog ? "text-[#475569]" : "text-[#4A5568]"
              )}
            >
              {title}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {onOpenTop10 ? (
            <button
              type="button"
              onClick={onOpenTop10}
              className={navBtnClass(top10Active)}
            >
              注目馬10選
            </button>
          ) : null}
          {!cardActive ? (
            onOpenCard ? (
              <button
                type="button"
                onClick={onOpenCard}
                className={navBtnClass(cardActive)}
              >
                出走表
              </button>
            ) : (
              <Link href="/?view=card" className={navBtnClass(cardActive)}>
                出走表
              </Link>
            )
          ) : null}
          {onOpenTop ? (
            <button
              type="button"
              onClick={onOpenTop}
              className={navBtnClass(false)}
            >
              トップ
            </button>
          ) : (
            <Link href="/" className={navBtnClass(false)}>
              トップ
            </Link>
          )}
        </div>
      </div>
    </nav>
  )
}
