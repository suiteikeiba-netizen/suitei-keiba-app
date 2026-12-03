import Link from "next/link"
import { BANNER_SRC } from "@/lib/blog-content"

export function BlogChrome({ children, banner = false }: { children: React.ReactNode; banner?: boolean }) {
  return (
    <div className="flex min-h-full flex-1 flex-col overflow-x-clip bg-[#f2fbf9] text-[#1E293B]">
      <header className="bg-[linear-gradient(180deg,#0284c7_0%,#0ea5e9_42%,#14b8a6_100%)] text-white">
        <div className="flex justify-center px-4 py-2">
          <Link
            href="/"
            className="rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-white/95 shadow-[0_1px_2px_rgba(7,20,15,0.25)] ring-1 ring-white/40"
          >
            データラボへ戻る
          </Link>
        </div>
        {banner ? (
          <img
            src={BANNER_SRC}
            alt="翠蹄ブログ。データでもっと、競馬を楽しく！"
            width={1672}
            height={941}
            className="mx-auto block h-auto w-full max-w-full object-contain"
          />
        ) : null}
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-[#0B281E]/10 bg-[#f2fbf9]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 py-4 text-xs text-[#64748B]">
          <Link href="/" className="font-semibold text-[#14532D]">
            データラボへ戻る
          </Link>
          <Link href="/blog" className="font-semibold text-[#14532D]">
            公式ブログ
          </Link>
          <Link href="/blog/admin" className="font-semibold text-[#14532D]">
            記事の管理
          </Link>
          <span>© 2026 翠蹄 SUITEI TURF LAB</span>
        </div>
      </footer>
    </div>
  )
}
