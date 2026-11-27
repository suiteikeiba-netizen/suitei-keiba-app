"use client"

import { useEffect, useId, useState } from "react"
import { createPortal } from "react-dom"
import { AccentTitle } from "@/components/section-mark"

export function GuideButton() {
  const [open, setOpen] = useState(false)
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false)
    }
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener("keydown", onKey)
    }
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative z-20 cursor-pointer rounded-full border-2 border-white bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
      >
        翠蹄とは？ | 使い方
      </button>
      {open
        ? createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 p-4 sm:items-center"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="max-h-[min(40rem,calc(100vh-2rem))] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 text-foreground opacity-100 shadow-2xl ring-1 ring-foreground/10 sm:p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium tracking-[0.22em] text-primary">SUITEI TURF LAB</p>
                <h2 id={titleId} className="mt-1 font-heading text-2xl">
                  翠蹄とは
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full px-2.5 py-1 text-xs text-muted-foreground ring-1 ring-border hover:bg-muted"
              >
                閉じる
              </button>
            </div>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              翠蹄は、開催場や芝・ダート、距離、クラス、騎手、種牡馬などの条件で過去成績を集計し、レース前の全頭スコアを同じ画面で見られる競馬データ分析です。出走前の一括評価もそのまま使えます。
            </p>
            <dl className="mt-5 space-y-3 text-sm leading-6">
              <div>
                <dt className="font-medium text-primary">条件検索</dt>
                <dd className="text-muted-foreground">
                  競馬場、芝/ダート、距離、クラスを選び、必要なら騎手と種牡馬も加えます。選んでいない項目はすべて含みます。集計期間は平場5年・重賞10年が標準で、3年・1年・全期間にも切り替えられます。
                </dd>
              </div>
              <div>
                <dt className="font-medium text-primary">出走表・一括スコア評価</dt>
                <dd className="text-muted-foreground">
                  画面上のタブを切り替えると、そのレースの全頭を平場5年・重賞10年の成績と照合し、SからCの評価とスコアを並べます。スピード指数、乗り替わりの継続回数、レース間隔も点数に入ります。馬名を開くと内訳が出ます。
                </dd>
              </div>
            </dl>
            <p className="mt-5 text-xs leading-5 text-muted-foreground">
              気に入った条件は名前をつけて保存でき、URLでも共有できます。集計とランキングはCSVで書き出せます。
            </p>
          </div>
        </div>,
        document.body
      )
        : null}
    </>
  )
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-foreground/8 bg-card">
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 sm:px-6 lg:grid-cols-[1.2fr_1fr] lg:px-8">
        <div>
          <AccentTitle as="span" title="翠蹄" titleClassName="text-lg" />
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
            コース・馬場・ラップ（PCI・RPCI）・スピード指数・同コース持ちタイム・前走着差・血統・ローテ・乗り替わり継続回数・騎手・厩舎・人気オッズまで、15以上の専門指標を掛け合わせて勝率・複勝率・単複回収率を瞬時に算出。さらに出走表の全頭を一括スコア化し、本命戦から大波乱までレース傾向を可視化する本格競馬データ分析ラボです。
          </p>
        </div>
        <div className="rounded-2xl bg-muted/70 px-4 py-3 text-xs leading-5 text-muted-foreground ring-1 ring-foreground/8">
          <p className="font-medium text-foreground">ご利用にあたって</p>
          <p className="mt-1">
            表示される成績は、JRAが公開するレース情報をもとにした独自集計です。現在の画面には動作確認用の初期データも含まれます。数字は参考情報であり、的中や利益を保証するものではありません。馬券の購入はご自身の判断と責任で行ってください。
          </p>
        </div>
      </div>
    </footer>
  )
}
