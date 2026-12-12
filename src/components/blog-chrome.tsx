import Link from "next/link"
import { BlogImage } from "@/components/blog-image"
import { SiteMenu } from "@/components/site-menu"
import { SubpageNavBar } from "@/components/subpage-nav-bar"
import { BANNER_SRC } from "@/lib/blog-content"

const LOGO_SRC = "/images/blog/blog_logo.webp"

export function BlogChrome({
  children,
  banner = false,
  navTitle = "公式ブログ",
}: {
  children: React.ReactNode
  banner?: boolean
  navTitle?: string
}) {
  return (
    <div className="flex min-h-full flex-1 flex-col overflow-x-clip bg-[#f2fbf9] text-[#1E293B]">
      <SubpageNavBar theme="blog" title={navTitle} />
      <header className="border-b border-white/30 bg-[linear-gradient(135deg,#0284c7_0%,#0ea5e9_55%,#10b981_100%)] text-white">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-2.5 sm:gap-4 sm:px-6 sm:py-3">
          <BlogImage src={LOGO_SRC} alt="翠蹄 SUITEI TURF LAB" width={960} height={397} sizes="(max-width: 640px) 46vw, 220px" eager className="h-[3.4rem] w-auto max-w-[46%] shrink-0 object-contain sm:h-16 sm:max-w-none" />
          <div className="min-w-0 flex-1">
            <p className="font-heading text-xl leading-tight font-bold tracking-wide text-white drop-shadow-[0_1px_2px_rgba(7,20,15,0.45)] sm:text-[1.35rem]">翠蹄ブログ</p>
            <p className="mt-1 text-xs leading-snug font-medium text-white/95 drop-shadow-[0_1px_1px_rgba(7,20,15,0.4)]">データでもっと、競馬を楽しく。</p>
            <SiteMenu current="blog" />
          </div>
        </div>
        {banner ? (
          <BlogImage
            src={BANNER_SRC}
            alt="翠蹄ブログ。データでもっと、競馬を楽しく！"
            width={1536}
            height={1024}
            sizes="100vw"
            preload
            className="mx-auto block h-auto w-full max-w-full object-contain"
          />
        ) : null}
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-[#0B281E]/10 bg-[#f2fbf9]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 py-4 text-xs text-[#64748B]">
          <Link href="/#data-search" scroll={false} className="font-semibold text-[#14532D]">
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
