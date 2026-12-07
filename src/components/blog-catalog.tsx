"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { BlogImage } from "@/components/blog-image"
import { BANNER_SRC, CATEGORIES, categoryOf, formatBlogDate, PROFILE_SRC, type BlogPost, type CategoryId } from "@/lib/blog-content"
import { cn } from "@/lib/utils"

function SectionTitle({ children }: { children: string }) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-bold text-[#0B281E]">
      <span className="h-4 w-1 rounded-full bg-[#D4AF37]" aria-hidden="true" />
      {children}
    </h2>
  )
}

function LatestCarousel({ posts }: { posts: BlogPost[] }) {
  const scroller = useRef<HTMLDivElement>(null)
  const paused = useRef(false)
  const resumeTimer = useRef<number | null>(null)
  const moving = useRef(false)
  const indexRef = useRef(0)
  const resetTimer = useRef<number | null>(null)
  const [index, setIndex] = useState(0)
  const count = posts.length
  const slides = count > 1 ? [...posts, ...posts.slice(0, Math.min(3, count))] : posts

  const stepSize = useCallback(() => {
    const el = scroller.current
    const card = el?.querySelector<HTMLElement>("[data-card]")
    if (!el || !card) return 0
    const gap = Number.parseFloat(getComputedStyle(el).columnGap || "0") || 0
    return card.offsetWidth + gap
  }, [])

  const go = useCallback(
    (target: number, behavior: ScrollBehavior = "smooth") => {
      const el = scroller.current
      if (!el || count === 0) return
      const step = stepSize()
      if (step <= 0) return
      if (resetTimer.current) window.clearTimeout(resetTimer.current)
      moving.current = true
      const finish = () => {
        window.setTimeout(() => {
          moving.current = false
        }, behavior === "smooth" ? 560 : 40)
      }
      if (target < 0) {
        el.scrollTo({ left: count * step, behavior: "auto" })
        indexRef.current = count - 1
        setIndex(count - 1)
        window.requestAnimationFrame(() => {
          el.scrollTo({ left: (count - 1) * step, behavior })
          finish()
        })
        return
      }
      el.scrollTo({ left: target * step, behavior })
      const logical = target % count
      indexRef.current = logical
      setIndex(logical)
      if (target >= count) {
        resetTimer.current = window.setTimeout(() => {
          el.scrollTo({ left: 0, behavior: "auto" })
        }, behavior === "smooth" ? 520 : 0)
      }
      finish()
    },
    [count, stepSize]
  )

  useEffect(() => {
    if (count < 2) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const timer = window.setInterval(() => {
      if (paused.current || moving.current) return
      go(indexRef.current + 1)
    }, 4000)
    return () => {
      window.clearInterval(timer)
      if (resetTimer.current) window.clearTimeout(resetTimer.current)
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current)
    }
  }, [count, go])

  function hold() {
    paused.current = true
    if (resumeTimer.current) window.clearTimeout(resumeTimer.current)
  }

  function release() {
    if (resumeTimer.current) window.clearTimeout(resumeTimer.current)
    resumeTimer.current = window.setTimeout(() => {
      paused.current = false
    }, 1200)
  }

  function onScroll() {
    if (moving.current || count < 2) return
    const step = stepSize()
    if (step <= 0) return
    const raw = Math.round((scroller.current?.scrollLeft ?? 0) / step)
    const logical = ((raw % count) + count) % count
    indexRef.current = logical
    setIndex(logical)
  }

  if (count === 0) return null

  return (
      <section className="mt-5" aria-roledescription="カルーセル" aria-label="新着記事" onMouseEnter={hold} onMouseLeave={release} onTouchStart={hold} onTouchEnd={release} onTouchCancel={release}>
      <SectionTitle>新着記事</SectionTitle>
      <div className="relative mt-2">
        {count > 1 ? (
          <>
            <button type="button" aria-label="前の記事" onClick={() => go(indexRef.current - 1)} className="absolute top-[34%] left-1 z-10 grid size-10 place-items-center rounded-full bg-[#0B281E]/90 text-[#F3E2A8] shadow">
              <Chevron direction="left" />
            </button>
            <button type="button" aria-label="次の記事" onClick={() => go(indexRef.current + 1)} className="absolute top-[34%] right-1 z-10 grid size-10 place-items-center rounded-full bg-[#0B281E]/90 text-[#F3E2A8] shadow">
              <Chevron direction="right" />
            </button>
          </>
        ) : null}
        <div ref={scroller} onScroll={onScroll} className="flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {slides.map((post, slideIndex) => {
            const item = categoryOf(post.category)
            const rank = slideIndex % count
            return (
              <Link
                key={`${post.slug}-${slideIndex < count ? "main" : "loop"}`}
                href={`/blog/${post.slug}`}
                data-card
                className="w-[84%] shrink-0 snap-start overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-[#0B281E]/10 sm:w-[calc((100%-0.75rem)/2)] lg:w-[calc((100%-1.5rem)/3)]"
              >
                <span className="relative block">
                  <BlogImage src={post.cover || item.cover} alt="" width={1200} height={800} sizes="(max-width: 640px) 84vw, (max-width: 1024px) 45vw, 320px" frameClassName="aspect-[16/10] w-full" className="object-cover" />
                  {rank < 2 ? <span className="absolute top-2 left-2 rounded-full bg-[#D4AF37] px-2 py-0.5 text-[10px] font-bold text-[#1C1408]">NEW</span> : null}
                </span>
                <span className="block px-3 py-2.5">
                  <span className="text-[11px] font-bold" style={{ color: item.color }}>
                    {item.label}
                  </span>
                  <span className="mt-1 block text-[11px] text-[#64748B]">{formatBlogDate(post.publishedAt)}</span>
                  <span className="mt-1 block line-clamp-2 text-sm leading-snug font-bold text-[#0B281E]">{post.title}</span>
                </span>
              </Link>
            )
          })}
        </div>
      </div>
      {count > 1 ? (
        <div className="mt-3 flex justify-center gap-2">
          {posts.map((post, dot) => (
            <button
              key={post.slug}
              type="button"
              aria-label={`${dot + 1}件目を表示`}
              aria-current={dot === index}
              onClick={() => go(dot)}
              className={cn("size-2.5 rounded-full", dot === index ? "bg-[#D4AF37]" : "bg-[#0B281E]/20")}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="size-5 fill-none stroke-current stroke-[2]">
      <path d={direction === "left" ? "M12 5 L7 10 L12 15" : "M8 5 L13 10 L8 15"} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function BlogCatalog({ posts }: { posts: BlogPost[] }) {
  const [category, setCategory] = useState<CategoryId | "all">("all")
  const selectedCategory = category === "all" ? null : categoryOf(category)
  const latest = useMemo(() => [...posts].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5), [posts])
  const visible = useMemo(() => {
    const rows = category === "all" ? posts : posts.filter((post) => post.category === category)
    return [...rows].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.updatedAt.localeCompare(a.updatedAt))
  }, [posts, category])

  function chooseCategory(id: CategoryId) {
    setCategory(id)
    document.getElementById("blog-categories")?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  return (
    <>
      <div className="relative w-full border-b border-white/30">
        <BlogImage
          src={BANNER_SRC}
          alt="翠蹄ブログ。データでもっと、競馬を楽しく！"
          width={1536}
          height={1024}
          sizes="100vw"
          preload
          className="mx-auto block h-auto w-full max-w-full object-contain"
        />
        <button
          type="button"
          aria-label="絞り込みを解除してすべての記事を表示"
          onClick={() => setCategory("all")}
          className="absolute top-[4%] right-[2%] left-[34%] h-[32%] cursor-pointer rounded-xl transition-colors hover:bg-white/10 active:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        />
        <nav
          aria-label="カテゴリーへ移動"
          className="absolute inset-x-[1.5%] top-[75%] bottom-[7%] grid grid-cols-[1.06fr_0.98fr_1fr_0.96fr] gap-[0.8%]"
        >
          {CATEGORIES.map((item) => {
            const selected = category === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-label={`${item.label}で絞り込む`}
                aria-pressed={selected}
                onClick={() => chooseCategory(item.id)}
                className={cn(
                  "h-full w-full cursor-pointer rounded-xl transition-colors hover:bg-white/15 active:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:rounded-2xl",
                  selected && "bg-white/15 ring-2 ring-white/90"
                )}
              />
            )
          })}
        </nav>
      </div>
      <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:px-6 sm:py-5">
      <section className="flex flex-col items-center gap-3 rounded-2xl bg-white px-4 py-3.5 shadow-sm ring-1 ring-[#0B281E]/10 sm:flex-row sm:items-start sm:gap-4 sm:px-4 sm:py-3">
        <div className="shrink-0 rounded-full bg-[#D4AF37] p-[3px]">
          <div className="rounded-full bg-[#14532D] p-[3px]">
            <BlogImage src={PROFILE_SRC} alt="サイト管理人" width={640} height={640} sizes="80px" frameClassName="size-20 rounded-full bg-white sm:size-[72px]" className="object-cover object-[center_18%]" />
          </div>
        </div>
        <div className="min-w-0 w-full">
          <p className="text-sm font-bold text-[#0B281E]">サイト管理人</p>
          <p className="mt-1 inline-flex rounded-full bg-[#0B281E] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#D4AF37]">SITE ADMIN / データ分析担当</p>
          <div className="mt-2 space-y-2 text-[13px] leading-6 text-[#1E293B] sm:text-sm">
            <p>競馬データラボ「翠蹄（SUITEI TURF LAB）」の管理人です。</p>
            <p>
              感覚や印象だけに頼らず、過去5年分のレースデータを基本に、重賞については過去10年分のデータも分析。JRA公式の成績データをもとに、PCI・スピード指数・回収率などを独自に集計・検証し、「本当に期待値のある馬」を探求しています。
            </p>
            <p>助手たちと一緒に、データの見方や重賞の狙い目を分かりやすくお届けします！</p>
          </div>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {["#JRAデータ分析", "#回収率重視", "#重賞攻略", "#レース回顧"].map((tag) => (
              <li key={tag} className="rounded-full bg-[#F3E2A8]/70 px-2 py-0.5 text-[11px] font-bold text-[#14532D]">
                {tag}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <LatestCarousel posts={latest} />

      <section id="blog-categories" className="mt-5 scroll-mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>カテゴリーから探す</SectionTitle>
          {selectedCategory ? (
            <button
              type="button"
              onClick={() => setCategory("all")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#0B281E]/15 bg-white px-2.5 py-1 text-xs font-bold text-[#0B281E] shadow-xs transition-colors hover:bg-[#0B281E]/5 active:bg-[#0B281E]/10"
            >
              × 絞り込み解除（すべて表示）
            </button>
          ) : null}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2.5 sm:gap-3">
          {CATEGORIES.map((item) => {
            const selected = category === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setCategory(selected ? "all" : item.id)}
                className={cn("overflow-hidden rounded-2xl bg-white text-left shadow-sm ring-2", selected ? "ring-[#D4AF37]" : "ring-transparent")}
              >
                <BlogImage src={item.cover} alt="" width={1200} height={800} sizes="(max-width: 640px) 50vw, 280px" frameClassName="aspect-[16/10] w-full" className="object-cover" />
                <span className="block px-2.5 pt-2 text-[13px] leading-snug font-bold sm:text-sm" style={{ color: item.color }}>
                  {item.label}
                </span>
                <span className="block px-2.5 pt-0.5 pb-2.5 text-[11px] leading-snug text-[#64748B]">{item.description}</span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="mt-5">
        <SectionTitle>{selectedCategory ? `${selectedCategory.label}の記事一覧` : "すべての記事一覧"}</SectionTitle>
        <div className="mt-2 space-y-3">
          {visible.length === 0 ? <p className="py-10 text-center text-sm text-[#64748B]">このカテゴリーの記事はまだありません。</p> : null}
          {visible.map((post) => {
            const item = categoryOf(post.category)
            return (
              <Link key={post.slug} href={`/blog/${post.slug}`} className="flex gap-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-[#0B281E]/10">
                <BlogImage src={post.cover || item.cover} alt="" width={1200} height={800} sizes="144px" frameClassName="h-20 w-28 shrink-0 rounded-xl sm:h-24 sm:w-36" className="object-cover" />
                <span className="min-w-0">
                  <span className="text-[11px] font-bold" style={{ color: item.color }}>
                    {item.label}
                  </span>
                  <span className="mt-1 block text-sm leading-snug font-bold text-[#0B281E]">{post.title}</span>
                  <span className="mt-1 block text-[11px] text-[#64748B]">{formatBlogDate(post.publishedAt)}</span>
                </span>
              </Link>
            )
          })}
        </div>
      </section>
      </div>
    </>
  )
}
