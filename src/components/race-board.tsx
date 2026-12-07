"use client"

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ShareLink } from "@/components/share-link"
import { AccentTitle } from "@/components/section-mark"
import { createSupabase } from "@/lib/supabase"
import type { UpcomingRace } from "@/lib/upcoming"
import { cn } from "@/lib/utils"

export type RaceComment = {
  id: string
  race_id: string
  res_number: number
  nickname: string
  honmei_horse: string | null
  comment: string
  likes: number
  created_at: string
}

const NG_WORDS = ["死ね", "氏ね", "殺す", "殺せ", "バカ", "馬鹿", "アホ", "クソ", "くそ", "基地外", "きちがい", "うざい", "ウザい"]
const NICK_KEY = "keiba-board-nickname"
const LAST_KEY = "keiba-board-last"
const LIKE_KEY = "keiba-board-likes"
const COOLDOWN_MS = 10_000

function subscribeLocal(onStoreChange: () => void) {
  window.addEventListener("keiba-board", onStoreChange)
  window.addEventListener("storage", onStoreChange)
  return () => {
    window.removeEventListener("keiba-board", onStoreChange)
    window.removeEventListener("storage", onStoreChange)
  }
}

function notifyLocal() {
  window.dispatchEvent(new Event("keiba-board"))
}

function parseLikes(raw: string) {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []
  } catch {
    return []
  }
}

function blocked(text: string) {
  return NG_WORDS.some((word) => text.includes(word))
}

function readableError(message: string) {
  if (/schema cache|does not exist|PGRST205/i.test(message)) {
    return "Supabase で supabase/race_comments.sql を実行してください。"
  }
  return message
}

function formatWhen(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return new Intl.DateTimeFormat("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

function AnchorText({
  text,
  comments,
}: {
  text: string
  comments: RaceComment[]
}) {
  const parts = text.split(/(>>\d+)/g)
  return (
    <>
      {parts.map((part, index) => {
        const matched = /^>>(\d+)$/.exec(part)
        if (!matched) return <span key={`${index}-${part}`}>{part}</span>
        const number = Number(matched[1])
        const target = comments.find((item) => item.res_number === number)
        return <Anchor key={`${index}-${part}`} number={number} target={target} />
      })}
    </>
  )
}

function Anchor({ number, target }: { number: number; target: RaceComment | undefined }) {
  const [hover, setHover] = useState(false)
  const [pinned, setPinned] = useState(false)
  const shown = hover || pinned
  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button
        type="button"
        className="font-semibold text-primary underline decoration-primary/40"
        onClick={() => {
          setPinned((current) => !current)
          document.getElementById(`race-comment-${number}`)?.scrollIntoView({ behavior: "smooth", block: "center" })
        }}
      >
        &gt;&gt;{number}
      </button>
      {shown ? (
        <span
          role="tooltip"
          className="absolute top-full left-0 z-30 mt-1 w-64 rounded-lg bg-card p-2 text-left text-xs leading-5 text-foreground shadow-lg ring-1 ring-foreground/10"
        >
          {target ? (
            <>
              <span className="font-semibold">
                {target.res_number} {target.nickname}
              </span>
              {target.honmei_horse ? <span className="ml-1 text-primary">◎{target.honmei_horse}</span> : null}
              <span className="mt-1 block whitespace-pre-wrap">{target.comment}</span>
            </>
          ) : (
            <span>該当するレスがありません</span>
          )}
        </span>
      ) : null}
    </span>
  )
}

const COMMENT_COLUMNS = "id, race_id, res_number, nickname, honmei_horse, comment, likes, created_at"
const commentInflight = new Map<string, Promise<{ comments: RaceComment[]; error: string }>>()

export function fetchRaceComments(raceId: string) {
  const pending = commentInflight.get(raceId)
  if (pending) return pending
  const task = readRaceComments(raceId).finally(() => {
    if (commentInflight.get(raceId) === task) commentInflight.delete(raceId)
  })
  commentInflight.set(raceId, task)
  return task
}

async function readRaceComments(raceId: string): Promise<{ comments: RaceComment[]; error: string }> {
  try {
    const client = createSupabase()
    const { data, error } = await client
      .from("race_comments")
      .select(COMMENT_COLUMNS)
      .eq("race_id", raceId)
      .order("res_number", { ascending: true })
    if (error) return { comments: [], error: readableError(error.message || "掲示板を読めませんでした。") }
    return { comments: (data ?? []) as RaceComment[], error: "" }
  } catch (error) {
    return { comments: [], error: error instanceof Error ? error.message : "掲示板を読めませんでした。" }
  }
}

export function RaceBoard({
  race,
  shareHref,
  initialComments,
  initialError = "",
}: {
  race: UpcomingRace
  shareHref: string
  initialComments?: RaceComment[]
  initialError?: string
}) {
  const seeded = initialComments !== undefined
  const formRef = useRef<HTMLTextAreaElement>(null)
  const [comments, setComments] = useState<RaceComment[]>(initialComments ?? [])
  const savedNick = useSyncExternalStore(subscribeLocal, () => localStorage.getItem(NICK_KEY) ?? "", () => "")
  const likesRaw = useSyncExternalStore(subscribeLocal, () => localStorage.getItem(LIKE_KEY) ?? "[]", () => "[]")
  const liked = useMemo(() => parseLikes(likesRaw), [likesRaw])
  const [nickname, setNickname] = useState<string | null>(null)
  const [honmei, setHonmei] = useState("")
  const [comment, setComment] = useState("")
  const [notice, setNotice] = useState("")
  const [error, setError] = useState(initialError)
  const [loading, setLoading] = useState(!seeded)
  const [posting, setPosting] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const nameValue = nickname ?? savedNick
  const client = useMemo(() => {
    try {
      return createSupabase()
    } catch {
      return null
    }
  }, [])
  const horses = useMemo(
    () => [...race.horses].sort((a, b) => a.number - b.number),
    [race.horses]
  )

  useEffect(() => {
    if (!client) return
    let alive = true
    async function load() {
      const result = await fetchRaceComments(race.id)
      if (!alive) return
      setComments(result.comments)
      setError(result.error)
      setLoading(false)
    }

    if (!seeded || refresh !== 0) void load()
    const channel = client
      .channel(`race-comments-${race.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "race_comments", filter: `race_id=eq.${race.id}` },
        () => {
          void load()
        }
      )
      .subscribe()
    return () => {
      alive = false
      void client.removeChannel(channel)
    }
  }, [client, race.id, refresh, seeded])

  const support = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of comments) {
      if (!item.honmei_horse) continue
      counts.set(item.honmei_horse, (counts.get(item.honmei_horse) ?? 0) + 1)
    }
    const total = [...counts.values()].reduce((sum, value) => sum + value, 0)
    const top = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"))
      .slice(0, 3)
    return { total, top }
  }, [comments])

  function replyTo(number: number) {
    const token = `>>${number} `
    const field = formRef.current
    const start = field?.selectionStart ?? comment.length
    const end = field?.selectionEnd ?? start
    const next = `${comment.slice(0, start)}${token}${comment.slice(end)}`
    const caret = start + token.length
    setComment(next)
    requestAnimationFrame(() => {
      const node = formRef.current
      if (!node) return
      node.focus()
      node.setSelectionRange(caret, caret)
      node.scrollIntoView({ behavior: "smooth", block: "center" })
    })
  }

  async function like(id: string) {
    if (liked.includes(id) || !client) return
    const nextLiked = [...liked, id]
    localStorage.setItem(LIKE_KEY, JSON.stringify(nextLiked))
    notifyLocal()
    setComments((current) =>
      current.map((item) => (item.id === id ? { ...item, likes: item.likes + 1 } : item))
    )
    const { error: likeError } = await client.rpc("like_race_comment", { comment_id: id })
    if (likeError) setNotice("いいねを保存できませんでした")
  }

  async function submit() {
    const name = nameValue.trim() || "名無しさん"
    const body = comment.trim()
    if (name.length > 16) {
      setError("ニックネームは16文字までです")
      return
    }
    if (!body) {
      setError("コメントを入力してください")
      return
    }
    if (body.length > 500) {
      setError("コメントは500文字までです")
      return
    }
    if (blocked(name) || blocked(body)) {
      setError("使用できない言葉が含まれています")
      return
    }
    const last = Number(localStorage.getItem(LAST_KEY) ?? 0)
    const wait = COOLDOWN_MS - (Date.now() - last)
    if (wait > 0) {
      setError(`連続投稿は10秒あけてください（あと${Math.ceil(wait / 1000)}秒）`)
      return
    }
    if (!client) {
      setError("掲示板は Supabase の接続後に使えます。")
      return
    }
    setPosting(true)
    setError("")
    setNotice("")
    try {
      const { error: insertError } = await client.from("race_comments").insert({
        race_id: race.id,
        nickname: name,
        honmei_horse: honmei || null,
        comment: body,
      })
      if (insertError) {
        setError(readableError(insertError.message || "投稿できませんでした"))
        setPosting(false)
        return
      }
      localStorage.setItem(NICK_KEY, name)
      localStorage.setItem(LAST_KEY, String(Date.now()))
      notifyLocal()
      setComment("")
      setNotice("投稿しました")
      setRefresh((current) => current + 1)
    } catch {
      setError("掲示板は Supabase の接続後に使えます。")
    }
    setPosting(false)
  }

  if (!client) {
    return (
      <section id="race-board" className="scroll-mt-4 rounded-2xl border border-[#3B7A5E]/60 bg-gradient-to-b from-[#1E4635]/90 to-[#112A1F]/95 px-4 py-4 text-sm text-destructive shadow-lg shadow-black/40 backdrop-blur-sm sm:px-5">
        掲示板は Supabase の接続後に使えます。supabase/race_comments.sql を実行してください。
      </section>
    )
  }

  return (
    <section id="race-board" className="scroll-mt-4 rounded-2xl border border-[#3B7A5E]/60 bg-gradient-to-b from-[#1E4635]/90 to-[#112A1F]/95 shadow-lg shadow-black/40 backdrop-blur-sm">
      <div className="flex flex-col gap-3 border-b px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <AccentTitle
          eyebrow="GRADED RACE"
          title="重賞限定 予想・情報交換掲示板"
          description={`${race.raceNo}R ${race.raceName} のスレッドです。>>返信でアンカーを挿入できます。`}
          titleClassName="text-lg"
        />
        <div className="self-end sm:self-auto">
          <ShareLink href={shareHref} label="掲示板をシェア" />
        </div>
      </div>
      <div className="space-y-4 px-4 py-4 sm:px-5">
        <div>
          <p className="text-xs font-medium">みんなの本命支持率</p>
          {support.total === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">本命の投票はまだありません。</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {support.top.map(([name, count], index) => {
                const horse = horses.find((item) => item.name === name)
                const ratio = Math.round((count / support.total) * 100)
                return (
                  <li key={name}>
                    <span className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="min-w-0 truncate font-medium">
                        {index + 1}. {horse ? `${horse.number} ` : ""}
                        {name}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {ratio}%（{count}）
                      </span>
                    </span>
                    <span className="mt-1 block h-2 overflow-hidden rounded-full bg-muted">
                      <span className="block h-full rounded-full bg-primary" style={{ width: `${ratio}%` }} />
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <form
          id="race-board-form"
          className="scroll-mt-6 space-y-2 rounded-xl bg-muted/40 p-3"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              aria-label="ニックネーム"
              placeholder="ニックネーム（未入力は名無しさん）"
              maxLength={16}
              value={nameValue}
              onChange={(event) => setNickname(event.target.value)}
            />
            <label className="block">
              <span className="sr-only">本命馬</span>
              <select
                aria-label="本命馬"
                value={honmei}
                onChange={(event) => setHonmei(event.target.value)}
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
              >
                <option value="">◎本命馬（任意）</option>
                {horses.map((horse) => (
                  <option key={horse.number} value={horse.name}>
                    {horse.number} {horse.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <textarea
            ref={formRef}
            aria-label="コメント"
            value={comment}
            maxLength={500}
            rows={4}
            placeholder="予想や根拠を書く"
            onChange={(event) => setComment(event.target.value)}
            className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm leading-6 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm leading-relaxed text-[#F8FAF8]">連続投稿は10秒あけてください。</p>
            <Button type="submit" size="sm" disabled={posting}>
              {posting ? "送信中" : "投稿する"}
            </Button>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          {notice === "投稿しました" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-primary">{notice}</p>
              <ShareLink href={shareHref} label="掲示板をシェア" />
            </div>
          ) : notice ? (
            <p className="text-xs text-primary">{notice}</p>
          ) : null}
        </form>

        {loading ? <p className="text-sm text-muted-foreground">掲示板を読み込んでいます。</p> : null}
        {!loading && error ? null : !loading && comments.length === 0 ? (
          <p className="text-sm text-muted-foreground">まだ投稿がありません。</p>
        ) : !loading ? (
          <ol className="space-y-3">
            {comments.map((item) => (
              <li
                key={item.id}
                id={`race-comment-${item.res_number}`}
                className="scroll-mt-24 rounded-xl bg-[#10241C] px-3 py-3 ring-1 ring-[#C4A15A]/25"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm">
                    <span className="mr-2 font-heading text-lg font-semibold tabular-nums text-primary">{item.res_number}</span>
                    <span className="font-medium">{item.nickname}</span>
                    {item.honmei_horse ? (
                      <span className="ml-2 text-xs text-primary">◎{item.honmei_horse}</span>
                    ) : null}
                  </p>
                  <time className="text-[11px] text-muted-foreground tabular-nums" dateTime={item.created_at}>
                    {formatWhen(item.created_at)}
                  </time>
                </div>
                <p className="mt-2 text-sm leading-7 whitespace-pre-wrap break-words">
                  <AnchorText text={item.comment} comments={comments} />
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => replyTo(item.res_number)}
                    className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium hover:bg-accent"
                  >
                    &gt;&gt;返信
                  </button>
                  <button
                    type="button"
                    disabled={liked.includes(item.id)}
                    onClick={() => void like(item.id)}
                    className={cn(
                      "rounded-full px-2.5 py-1 text-[11px] font-medium ring-1",
                      liked.includes(item.id)
                        ? "bg-primary text-primary-foreground ring-primary"
                        : "bg-card text-foreground ring-border hover:bg-accent"
                    )}
                  >
                    参考になった {item.likes}
                  </button>
                </div>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </section>
  )
}
