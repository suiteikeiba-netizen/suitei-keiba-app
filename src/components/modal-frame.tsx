"use client"

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react"
import { cn } from "@/lib/utils"

/** スマホは 100dvh の全面。上の透けと角丸は出さない。 */
export const modalOverlayClass = "fixed inset-0 flex h-[100dvh] max-h-[100dvh] items-stretch justify-center overflow-hidden p-0 sm:h-auto sm:max-h-none sm:items-center sm:overflow-visible sm:p-4"

export const modalPanelClass =
  "relative z-10 flex h-[100dvh] max-h-[100dvh] w-full flex-col overflow-hidden overscroll-contain rounded-none sm:h-auto sm:max-h-[min(92dvh,calc(100dvh-2rem))] sm:rounded-2xl"

/** タイトルと閉じるボタンの行。中身をスクロールしても画面外へ出さない。 */
export const modalHeaderClass = "sticky top-0 z-20 shrink-0"

/** flex-1（basis 0）だと親が高さ未確定のとき中身が潰れる。basis auto で内容分の高さを取り、max-height 超過時だけ縮めてスクロールする。 */
export const modalBodyClass = "min-h-0 flex-auto overflow-y-auto overscroll-contain"

type ModalEntry = {
  id: string
  close: () => void
}

const modalStack: ModalEntry[] = []
const closedByPop = new Set<string>()
let modalSeq = 0
let suppressPopCount = 0
let popListenerAttached = false

let scrollLockCount = 0
let savedScrollY = 0
let savedBodyStyle: {
  position: string
  top: string
  left: string
  right: string
  width: string
} | null = null

function acquireScrollLock() {
  if (typeof window === "undefined") return
  if (scrollLockCount === 0) {
    const body = document.body
    savedScrollY = window.scrollY
    savedBodyStyle = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
    }
    body.style.position = "fixed"
    body.style.top = `-${savedScrollY}px`
    body.style.left = "0"
    body.style.right = "0"
    body.style.width = "100%"
  }
  scrollLockCount += 1
}

function releaseScrollLock() {
  if (typeof window === "undefined" || scrollLockCount === 0) return
  scrollLockCount -= 1
  if (scrollLockCount === 0 && savedBodyStyle) {
    const body = document.body
    body.style.position = savedBodyStyle.position
    body.style.top = savedBodyStyle.top
    body.style.left = savedBodyStyle.left
    body.style.right = savedBodyStyle.right
    body.style.width = savedBodyStyle.width
    const restoreY = savedScrollY
    savedBodyStyle = null
    window.scrollTo({ top: restoreY, behavior: "auto" })
  }
}

function onGlobalPopState(event: PopStateEvent) {
  if (suppressPopCount > 0) {
    suppressPopCount -= 1
    event.stopImmediatePropagation()
    return
  }
  const top = modalStack[modalStack.length - 1]
  if (!top) return
  const currentModalId =
    window.history.state && typeof window.history.state === "object"
      ? (window.history.state as { __suiteiModal?: unknown }).__suiteiModal
      : null
  if (currentModalId === top.id) return
  modalStack.pop()
  closedByPop.add(top.id)
  event.stopImmediatePropagation()
  top.close()
}

function ensurePopListener() {
  if (typeof window === "undefined" || popListenerAttached) return
  window.addEventListener("popstate", onGlobalPopState, { capture: true })
  popListenerAttached = true
}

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
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    acquireScrollLock()
    return () => {
      releaseScrollLock()
    }
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") return
    ensurePopListener()
    modalSeq += 1
    const id = `modal-${modalSeq}`
    const entry: ModalEntry = { id, close: () => onCloseRef.current() }
    modalStack.push(entry)
    try {
      const baseState =
        window.history.state && typeof window.history.state === "object"
          ? (window.history.state as Record<string, unknown>)
          : {}
      window.history.pushState({ ...baseState, __suiteiModal: id }, "")
    } catch {
      // 履歴操作が制限される環境ではスキップ
    }

    return () => {
      const idx = modalStack.findIndex((item) => item.id === id)
      if (idx !== -1) modalStack.splice(idx, 1)
      if (closedByPop.has(id)) {
        closedByPop.delete(id)
        return
      }
      try {
        const currentModalId =
          window.history.state && typeof window.history.state === "object"
            ? (window.history.state as { __suiteiModal?: unknown }).__suiteiModal
            : null
        if (currentModalId === id) {
          suppressPopCount += 1
          window.history.back()
        }
      } catch {
        // 履歴操作が制限される環境ではスキップ
      }
    }
  }, [])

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
