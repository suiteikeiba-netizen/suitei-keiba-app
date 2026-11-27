export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-foreground/8 bg-card">
      <div className="mx-auto max-w-7xl space-y-3 px-4 py-5 sm:px-6 lg:px-8">
        <div className="rounded-2xl bg-muted/70 px-4 py-3 text-xs leading-5 text-muted-foreground ring-1 ring-foreground/8">
          <p className="font-medium text-foreground">ご留意事項（免責事項）</p>
          <p className="mt-1">
            表示される成績は、JRAが公開するレース情報をもとにした独自集計です。現在の画面には動作確認用の初期データも含まれます。数字は参考情報であり、的中や利益を保証するものではありません。馬券の購入はご自身の判断と責任で行ってください。
          </p>
        </div>
        <p className="text-center text-[11px] text-muted-foreground">© 2026 翠蹄 SUITEI TURF LAB</p>
      </div>
    </footer>
  )
}
