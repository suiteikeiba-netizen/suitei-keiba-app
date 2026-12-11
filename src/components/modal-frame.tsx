"use client"

import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** スマホは 100dvh の全面。上の透けと角丸は出さない。 */
export const modalOverlayClass = "fixed inset-0 flex h-[100dvh] max-h-[100dvh] items-stretch justify-center overflow-hidden p-0 sm:h-auto sm:max-h-none sm:items-center sm:overflow-visible sm:p-4"

export const modalPanelClass =
  "relative z-10 flex h-[100dvh] max-h-[100dvh] w-full flex-col overflow-hidden overscroll-contain rounded-none sm:h-auto sm:max-h-[min(92dvh,calc(100dvh-2rem))] sm:rounded-2xl"

/** タイトルと閉じるボタンの行。中身をスクロールしても画面外へ出さない。 */
export const modalHeaderClass = "sticky top-0 z-20 shrink-0"

/** flex-1（basis 0）だと親が高さ未確定のとき中身が潰れる。basis auto で内容分の高さを取り、max-height 超過時だけ縮めてスクロールする。 */
export const modalBodyClass = "min-h-0 flex-auto overflow-y-auto overscroll-contain"

export function ModalFrame({
  labelledBy,
  label,
  onClose,
  zClassName = "z-50",
  backdropClassName = "bg-black/50 backdrop-blur-xs",
  panelClassName,
  children,
}: {
  labelledBy?: string
  label?: string
  onClose: () => void
  zClassName?: string
  backdropClassName?: string
  panelClassName?: string
  children: ReactNode
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      className={cn(modalOverlayClass, zClassName)}
    >
      <button type="button" aria-label="閉じる" className={cn("absolute inset-0", backdropClassName)} onClick={onClose} />
      <div className={cn(modalPanelClass, panelClassName)} onClick={(event) => event.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}
