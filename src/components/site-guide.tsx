"use client"

import { useEffect, useId, useState } from "react"

const STRENGTHS = ["6カテゴリー詳細分析", "除外（NOT）検索", "出走表・一括スコア評価"]

const SHORTCUTS = [
  { label: STRENGTHS[0], mark: "↓" },
  { label: STRENGTHS[1], mark: "↓" },
  { label: STRENGTHS[2], mark: "›" },
] as const

export function FeatureMarks({
  onOpenCategories,
  onOpenExclude,
  onOpenCard,
}: {
  onOpenCategories: () => void
  onOpenExclude: () => void
  onOpenCard: () => void
}) {
  const actions = [onOpenCategories, onOpenExclude, onOpenCard]
  return (
    <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="機能へのショートカット">
      {SHORTCUTS.map((item, index) => (
        <button
          key={item.label}
          type="button"
          onClick={actions[index]}
          className="inline-flex items-center gap-1.5 rounded-full border border-white bg-white/25 px-3 py-1.5 text-xs font-medium tracking-wide text-white shadow-sm transition duration-150 hover:bg-white/35 active:translate-y-px active:scale-[0.98] active:bg-white/15"
        >
          <span>{item.label}</span>
          <span aria-hidden className="text-sm leading-none text-white/90">
            {item.mark}
          </span>
        </button>
      ))}
    </div>
  )
}

export function GuideButton() {
  const [open, setOpen] = useState(false)
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white ring-1 ring-white/25 hover:bg-white/16"
      >
        翠蹄とは？・使い方
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[oklch(0.2_0.03_165/0.46)] p-4 sm:items-center"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="max-h-[min(40rem,calc(100vh-2rem))] w-full max-w-xl overflow-y-auto rounded-2xl bg-card p-5 text-card-foreground shadow-xl ring-1 ring-foreground/10 sm:p-6"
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
              翠蹄は、条件を細かく切る検索と、レース前の全頭スコアを一つの画面に置いた競馬データ分析です。条件集計に慣れた方にも、除外検索と出走前の一括評価をそのまま使えます。
            </p>
            <dl className="mt-5 space-y-3 text-sm leading-6">
              <div>
                <dt className="font-medium text-primary">6カテゴリー詳細分析</dt>
                <dd className="text-muted-foreground">
                  コース、ラップ、血統、ローテ、人馬、人気をタブで分けています。選んでいない項目はすべて含みます。標準の集計は平場5年・重賞10年で、3年・1年・全期間にも切り替えられます。
                </dd>
              </div>
              <div>
                <dt className="font-medium text-primary">除外（NOT）検索</dt>
                <dd className="text-muted-foreground">
                  上部の「除外選択」に切り替えると、選んだ条件以外を集めます。含む条件と同時に使えます。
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
        </div>
      ) : null}
    </>
  )
}

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-foreground/8 bg-card">
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 sm:px-6 lg:grid-cols-[1.2fr_1fr] lg:px-8">
        <div>
          <p className="font-heading text-lg">翠蹄</p>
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
