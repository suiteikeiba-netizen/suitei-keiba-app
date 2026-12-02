import Link from "next/link"
import { SiteMenu } from "@/components/site-menu"
import { BANNER_SRC, PROFILE_SRC } from "@/lib/blog-content"

export function BlogChrome({ children, banner = false }: { children: React.ReactNode; banner?: boolean }) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-[#F9FBFA] text-[#1E293B]">
      <header className="border-b border-[#D4AF37]/40 bg-[#0B281E] text-[#F7F4EA]">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
          <img src={PROFILE_SRC} alt="" className="size-12 rounded-full bg-white object-cover object-[center_18%] ring-2 ring-[#14532D] ring-offset-2 ring-offset-[#D4AF37]" />
          <div className="min-w-0 flex-1">
            <p className="font-heading text-lg leading-none font-bold text-[#D4AF37]">翠蹄ブログ</p>
            <p className="mt-1 text-[11px] text-[#E6E2D8]">データでもっと、競馬を楽しく。</p>
            <SiteMenu current="blog" />
          </div>
        </div>
        {banner ? <img src={BANNER_SRC} alt="データでもっと、競馬を楽しく！翠蹄" className="block h-auto w-full" /> : null}
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-[#0B281E]/10 bg-white">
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
