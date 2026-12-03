"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/navigation"
import { deletePost, logout, savePost } from "@/app/blog/actions"
import { BlogArticle } from "@/components/blog-article"
import { BlogImage } from "@/components/blog-image"
import { XShareButton } from "@/components/x-share-button"
import {
  CATEGORIES,
  categoryOf,
  blocksFromManuscript,
  iconSrc,
  SPEAKERS,
  type BlogBlock,
  type BlogPost,
  type CategoryId,
  type Speaker,
} from "@/lib/blog-content"

function blockId() {
  return Math.random().toString(36).slice(2, 10)
}

function emptyPost(): BlogPost {
  const now = new Date().toISOString()
  return {
    slug: `note-${Date.now().toString(36)}`,
    title: "",
    excerpt: "",
    category: "guide",
    cover: categoryOf("guide").cover,
    body: [],
    status: "draft",
    publishedAt: now,
    updatedAt: now,
  }
}

async function compressImage(file: File) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) return ""
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, width, height)
  context.drawImage(bitmap, 0, 0, width, height)
  return canvas.toDataURL("image/jpeg", 0.72)
}

export function BlogAdmin({ posts }: { posts: BlogPost[] }) {
  const router = useRouter()
  const [editing, setEditing] = useState<BlogPost | null>(null)
  const [message, setMessage] = useState("")
  const [saveNote, setSaveNote] = useState("")
  const [saveTone, setSaveTone] = useState<"pending" | "ok" | "error">("pending")
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState(false)
  const [barReady, setBarReady] = useState(false)
  const [speaker, setSpeaker] = useState<Speaker>("admin")
  const [mood, setMood] = useState("laptop")
  const [line, setLine] = useState("")
  const [manuscript, setManuscript] = useState("")
  const selection = useRef<{ id: string; start: number; end: number } | null>(null)
  useEffect(() => {
    setBarReady(true)
  }, [])
  const moods = SPEAKERS[speaker].moods
  const activeMood = moods.some((item) => item.id === mood) ? mood : moods[0]?.id ?? ""

  const sorted = useMemo(() => [...posts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [posts])

  function update(partial: Partial<BlogPost>) {
    setEditing((current) => (current ? { ...current, ...partial } : current))
  }

  function updateBlock(id: string, partial: Partial<BlogBlock>) {
    setEditing((current) => {
      if (!current) return current
      return {
        ...current,
        body: current.body.map((block) => (block.id === id ? ({ ...block, ...partial } as BlogBlock) : block)),
      }
    })
  }

  function addBlock(block: BlogBlock) {
    setEditing((current) => (current ? { ...current, body: [...current.body, block] } : current))
  }

  function moveBlock(id: string, direction: -1 | 1) {
    setEditing((current) => {
      if (!current) return current
      const index = current.body.findIndex((block) => block.id === id)
      const next = index + direction
      if (index < 0 || next < 0 || next >= current.body.length) return current
      const body = [...current.body]
      const [item] = body.splice(index, 1)
      body.splice(next, 0, item)
      return { ...current, body }
    })
  }

  function removeBlock(id: string) {
    setEditing((current) => (current ? { ...current, body: current.body.filter((block) => block.id !== id) } : current))
  }

  async function persist(status: BlogPost["status"]) {
    if (!editing || busy) return
    setBusy(true)
    setSaveTone("pending")
    setSaveNote(status === "published" ? "公開中..." : "保存中...")
    try {
      const result = await savePost({ ...editing, status })
      setSaveTone(result.ok ? "ok" : "error")
      setSaveNote(result.ok ? (status === "published" ? "公開完了" : "下書きを保存しました") : result.message)
      if (result.ok) {
        setEditing({ ...editing, status })
        router.refresh()
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : "保存できませんでした。"
      setSaveTone("error")
      setSaveNote(detail)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!editing) return
    if (!window.confirm("この記事をデータベースから削除しますか？")) return
    setBusy(true)
    const result = await deletePost(editing.slug)
    setMessage(result.message)
    setBusy(false)
    if (result.ok) {
      setEditing(null)
      router.refresh()
    }
  }

  if (!editing) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-heading text-2xl font-bold text-[#0B281E]">記事の管理</h1>
          <form action={logout}>
            <button type="submit" className="rounded-full px-3 py-1.5 text-xs font-bold text-[#14532D] ring-1 ring-[#14532D]/30">
              ログアウト
            </button>
          </form>
        </div>
        <button
          type="button"
          onClick={() => setEditing(emptyPost())}
          className="mt-4 min-h-11 w-full rounded-xl bg-[#14532D] text-sm font-bold text-white"
        >
          新しい記事
        </button>
        <div className="mt-4 space-y-2">
          {sorted.map((post) => {
            const category = categoryOf(post.category)
            return (
              <div key={post.slug} className="flex flex-wrap items-center gap-2 rounded-2xl bg-white px-3 py-3 ring-1 ring-[#0B281E]/10">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold" style={{ color: category.color }}>
                    {category.label}
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-[#0B281E]">{post.title || "無題"}</p>
                  <p className="mt-1 text-[11px] font-bold text-[#64748B]">{post.status === "published" ? "公開" : "下書き"}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing(post)}
                  className="inline-flex min-h-12 shrink-0 items-center rounded-full px-4 text-sm font-bold text-[#14532D] ring-1 ring-[#14532D]/30"
                >
                  編集
                </button>
                <XShareButton title={post.title} slug={post.slug} label="Xで告知" />
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-4 pb-[calc(9rem+env(safe-area-inset-bottom))] sm:px-6">
      <button type="button" onClick={() => setEditing(null)} className="text-sm font-bold text-[#14532D]">
        ← 一覧へ
      </button>
      <form
        className="relative z-30 mt-3"
        onSubmit={(event) => {
          event.preventDefault()
          const submitter = (event.nativeEvent as SubmitEvent).submitter
          const status = submitter?.getAttribute("value") === "published" ? "published" : "draft"
          void persist(status)
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          <button
            type="submit"
            value="draft"
            disabled={busy}
            className="min-h-12 touch-manipulation rounded-xl bg-white text-sm font-bold text-[#0B281E] ring-1 ring-[#0B281E]/20 disabled:opacity-60"
          >
            下書き保存
          </button>
          <button
            type="submit"
            value="published"
            disabled={busy}
            className="min-h-12 touch-manipulation rounded-xl bg-[#D4AF37] text-sm font-bold text-[#1C1408] disabled:opacity-60"
          >
            公開する
          </button>
        </div>
        {saveNote ? (
          <p
            role="status"
            className={`mt-2 text-sm font-bold ${saveTone === "error" ? "text-red-700" : "text-[#14532D]"}`}
          >
            {saveNote}
          </p>
        ) : null}
      </form>
      <div className="mt-3 space-y-3">
        <label className="block text-xs font-bold text-[#14532D]">
          タイトル
          <input
            value={editing.title}
            onChange={(event) => update({ title: event.target.value })}
            className="mt-1 min-h-11 w-full rounded-xl border border-[#0B281E]/15 bg-white px-3 text-base text-[#1E293B]"
          />
        </label>
        <label className="block text-xs font-bold text-[#14532D]">
          抜粋
          <textarea
            value={editing.excerpt}
            onChange={(event) => update({ excerpt: event.target.value })}
            rows={2}
            className="mt-1 w-full rounded-xl border border-[#0B281E]/15 bg-white px-3 py-2 text-base text-[#1E293B]"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs font-bold text-[#14532D]">
            カテゴリー
            <select
              value={editing.category}
              onChange={(event) => {
                const category = event.target.value as CategoryId
                update({ category, cover: editing.cover.startsWith("/images/blog/category-") ? categoryOf(category).cover : editing.cover })
              }}
              className="mt-1 min-h-11 w-full rounded-xl border border-[#0B281E]/15 bg-white px-2 text-sm"
            >
              {CATEGORIES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-bold text-[#14532D]">
            スラッグ
            <input
              value={editing.slug}
              onChange={(event) => update({ slug: event.target.value })}
              className="mt-1 min-h-11 w-full rounded-xl border border-[#0B281E]/15 bg-white px-3 text-sm"
            />
          </label>
        </div>
      </div>

      <div className="mt-4 space-y-3">
        {editing.body.map((block, index) => (
          <div key={block.id} className="rounded-2xl bg-white p-3 ring-1 ring-[#0B281E]/10">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold text-[#64748B]">
                {index + 1}. {block.type === "heading" ? "見出し" : block.type === "paragraph" ? "本文" : block.type === "point" ? "ポイント枠" : block.type === "image" ? "画像" : "吹き出し"}
              </p>
              <div className="flex gap-1">
                <button type="button" onClick={() => moveBlock(block.id, -1)} className="min-h-9 rounded-lg bg-[#F9FBFA] px-2 text-xs font-bold">
                  上へ
                </button>
                <button type="button" onClick={() => moveBlock(block.id, 1)} className="min-h-9 rounded-lg bg-[#F9FBFA] px-2 text-xs font-bold">
                  下へ
                </button>
                <button type="button" onClick={() => removeBlock(block.id)} className="min-h-9 rounded-lg px-2 text-xs font-bold text-red-700">
                  削除
                </button>
              </div>
            </div>
            {block.type === "heading" ? (
              <div className="space-y-2">
                <select
                  value={block.level}
                  onChange={(event) => updateBlock(block.id, { level: Number(event.target.value) === 3 ? 3 : 2 })}
                  className="min-h-10 rounded-lg border border-[#0B281E]/15 px-2 text-sm"
                >
                  <option value={2}>大見出し</option>
                  <option value={3}>小見出し</option>
                </select>
                <input
                  value={block.text}
                  onChange={(event) => updateBlock(block.id, { text: event.target.value })}
                  className="min-h-11 w-full rounded-xl border border-[#0B281E]/15 px-3"
                />
              </div>
            ) : null}
            {block.type === "paragraph" || block.type === "point" ? (
              <div className="space-y-2">
                {block.type === "point" ? (
                  <input
                    value={block.title}
                    onChange={(event) => updateBlock(block.id, { title: event.target.value })}
                    placeholder="枠の見出し"
                    className="min-h-11 w-full rounded-xl border border-[#0B281E]/15 px-3"
                  />
                ) : null}
                <textarea
                  value={block.text}
                  onChange={(event) => updateBlock(block.id, { text: event.target.value })}
                  onSelect={(event) => {
                    selection.current = { id: block.id, start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }
                  }}
                  rows={4}
                  className="w-full rounded-xl border border-[#0B281E]/15 px-3 py-2 text-base"
                />
                <button
                  type="button"
                  onClick={() => {
                    const mark = selection.current?.id === block.id ? selection.current : null
                    const start = mark?.start ?? block.text.length
                    const end = mark?.end ?? start
                    const selected = block.text.slice(start, end) || "太字"
                    updateBlock(block.id, { text: `${block.text.slice(0, start)}**${selected}**${block.text.slice(end)}` })
                  }}
                  className="min-h-9 rounded-lg bg-[#0B281E] px-3 text-xs font-bold text-[#D4AF37]"
                >
                  選択範囲を太字
                </button>
              </div>
            ) : null}
            {block.type === "image" ? (
              <div className="space-y-2">
                {block.src ? <BlogImage src={block.src} alt="" width={640} height={400} sizes="240px" className="max-h-40 w-auto rounded-xl" /> : null}
                <input
                  value={block.alt}
                  onChange={(event) => updateBlock(block.id, { alt: event.target.value })}
                  placeholder="画像の説明"
                  className="min-h-11 w-full rounded-xl border border-[#0B281E]/15 px-3"
                />
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (event) => {
                    const file = event.target.files?.[0]
                    if (!file) return
                    const src = await compressImage(file)
                    if (src) updateBlock(block.id, { src, alt: block.alt || file.name })
                  }}
                  className="block w-full text-sm"
                />
              </div>
            ) : null}
            {block.type === "bubble" ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <BlogImage src={iconSrc(block.speaker, block.mood)} alt="" width={256} height={256} sizes="48px" frameClassName="size-12 shrink-0 rounded-full" className="object-cover" />
                  <p className="text-xs font-bold text-[#14532D]">
                    {SPEAKERS[block.speaker].label} / {SPEAKERS[block.speaker].moods.find((item) => item.id === block.mood)?.label}
                  </p>
                </div>
                <textarea
                  value={block.text}
                  onChange={(event) => updateBlock(block.id, { text: event.target.value })}
                  rows={3}
                  className="w-full rounded-xl border border-[#0B281E]/15 px-3 py-2 text-base"
                />
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <section className="mt-4 rounded-2xl bg-white p-3 ring-1 ring-[#0B281E]/10">
        <p className="text-xs font-bold text-[#14532D]">原稿をまとめて変換</p>
        <p className="mt-1 text-[11px] leading-5 text-[#64748B]">
          空行で区切ります。吹き出しは「とら（疑問）：セリフ」「りん（驚き）：セリフ」「管理人（納得）：セリフ」です。
        </p>
        <textarea
          value={manuscript}
          onChange={(event) => setManuscript(event.target.value)}
          rows={5}
          placeholder={"とら（疑問）：数字がたくさんあるよ\n\nりん（驚き）：本当？\n\n管理人（納得）：最初に見るのは3つだけ。"}
          className="mt-2 w-full rounded-xl border border-[#0B281E]/15 px-3 py-2 text-base"
        />
        <button
          type="button"
          onClick={() => {
            const blocks = blocksFromManuscript(manuscript)
            if (blocks.length === 0) {
              setMessage("変換できる行がありません。話者は「とら」「りん」「管理人」です。")
              return
            }
            setEditing((current) => (current ? { ...current, body: [...current.body, ...blocks] } : current))
            setManuscript("")
            setMessage(`${blocks.length}件を追加しました。`)
          }}
          className="mt-2 min-h-11 w-full rounded-xl bg-[#14532D] text-sm font-bold text-white"
        >
          原稿をブロックに変換
        </button>
      </section>

      <section className="mt-4 rounded-2xl bg-white p-3 ring-1 ring-[#D4AF37]">
        <p className="text-xs font-bold text-[#14532D]">吹き出しを追加</p>
        <div className="mt-2 flex gap-2">
          {(Object.keys(SPEAKERS) as Speaker[]).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setSpeaker(item)
                setMood(SPEAKERS[item].moods[0]?.id ?? "")
              }}
              className={`min-h-10 flex-1 rounded-xl text-xs font-bold ${speaker === item ? "bg-[#14532D] text-white" : "bg-[#F9FBFA] text-[#1E293B]"}`}
            >
              {SPEAKERS[item].label}
            </button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {moods.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMood(item.id)}
              className={`rounded-xl p-1 ${activeMood === item.id ? "ring-2 ring-[#D4AF37]" : ""}`}
            >
              <BlogImage src={item.src} alt={item.label} width={256} height={256} sizes="56px" frameClassName="mx-auto size-14 rounded-full" className="object-cover" />
              <span className="mt-1 block text-center text-[10px] font-bold text-[#1E293B]">{item.label}</span>
            </button>
          ))}
        </div>
        <textarea
          value={line}
          onChange={(event) => setLine(event.target.value)}
          rows={2}
          placeholder="セリフ"
          className="mt-2 w-full rounded-xl border border-[#0B281E]/15 px-3 py-2 text-base"
        />
        <button
          type="button"
          onClick={() => {
            if (!line.trim()) return
            addBlock({ id: blockId(), type: "bubble", speaker, mood: activeMood, text: line.trim() })
            setLine("")
          }}
          className="mt-2 min-h-11 w-full rounded-xl bg-[#D4AF37] text-sm font-bold text-[#1C1408]"
        >
          この吹き出しを追加
        </button>
      </section>

      {preview ? (
        <div className="mt-4 rounded-2xl bg-[#F9FBFA] ring-1 ring-[#0B281E]/10">
          <BlogArticle post={editing} />
        </div>
      ) : null}
      {message ? <p className="mt-3 text-sm font-bold text-[#14532D]">{message}</p> : null}

      {barReady
        ? createPortal(
            <div className="fixed inset-x-0 bottom-0 z-[80] border-t border-[#D4AF37]/50 bg-[#0B281E] px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              <div className="mx-auto max-w-3xl space-y-1">
                <div className="flex gap-1 overflow-x-auto">
                  <button type="button" onClick={() => addBlock({ id: blockId(), type: "heading", level: 2, text: "見出し" })} className="min-h-11 shrink-0 touch-manipulation rounded-xl bg-white/10 px-3 text-xs font-bold text-[#F7F4EA]">
                    見出し
                  </button>
                  <button type="button" onClick={() => addBlock({ id: blockId(), type: "paragraph", text: "" })} className="min-h-11 shrink-0 touch-manipulation rounded-xl bg-white/10 px-3 text-xs font-bold text-[#F7F4EA]">
                    本文
                  </button>
                  <button type="button" onClick={() => addBlock({ id: blockId(), type: "point", title: "ポイント", text: "" })} className="min-h-11 shrink-0 touch-manipulation rounded-xl bg-white/10 px-3 text-xs font-bold text-[#F7F4EA]">
                    ポイント枠
                  </button>
                  <button type="button" onClick={() => addBlock({ id: blockId(), type: "image", src: "", alt: "" })} className="min-h-11 shrink-0 touch-manipulation rounded-xl bg-white/10 px-3 text-xs font-bold text-[#F7F4EA]">
                    画像
                  </button>
                  <button type="button" onClick={() => setPreview((value) => !value)} className="min-h-11 shrink-0 touch-manipulation rounded-xl bg-white/10 px-3 text-xs font-bold text-[#F7F4EA]">
                    {preview ? "編集" : "プレビュー"}
                  </button>
                  <button type="button" disabled={busy} onClick={remove} className="min-h-11 shrink-0 touch-manipulation rounded-xl px-3 text-xs font-bold text-red-200">
                    削除
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button type="button" disabled={busy} onClick={() => void persist("draft")} className="min-h-12 touch-manipulation rounded-xl bg-white text-sm font-bold text-[#0B281E] disabled:opacity-60">
                    下書き
                  </button>
                  <button type="button" disabled={busy} onClick={() => void persist("published")} className="min-h-12 touch-manipulation rounded-xl bg-[#D4AF37] text-sm font-bold text-[#1C1408] disabled:opacity-60">
                    公開
                  </button>
                </div>
                {saveNote ? <p role="status" className={`px-1 text-xs font-bold ${saveTone === "error" ? "text-red-200" : "text-[#F3E2A8]"}`}>{saveNote}</p> : null}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
