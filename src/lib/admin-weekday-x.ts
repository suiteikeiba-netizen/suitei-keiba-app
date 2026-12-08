import { SITE_URL } from "@/lib/share"

export type AdminPostDay = "thu" | "fri"

export type AdminWeekdayXPostConfig = {
  day: AdminPostDay
  badge: string
  deadlineNote: string
  buttonLabel: string
  description: string
  text: string
  intentUrl: string
}

/** 日本時間（Asia/Tokyo）の曜日略称（Sun/Mon/Tue/Wed/Thu/Fri/Sat）を返す。 */
export function tokyoWeekday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    weekday: "short",
  }).format(now)
}

/**
 * 管理者モード（?debug_mode=true）かつ日本時間の木曜・金曜のみ対象曜日を返す。
 * 木曜 23:59（JST）を過ぎると木曜ボタンは消え、金曜 23:59（JST）を過ぎると金曜ボタンも消える。
 */
export function resolveAdminPostDay(search: string, now = new Date()): AdminPostDay | null {
  const params = new URLSearchParams(search)
  if (params.get("debug_mode") !== "true") return null
  const preview = params.get("debug_day")
  if (preview === "thu" || preview === "fri") return preview
  const wd = tokyoWeekday(now)
  if (wd === "Thu") return "thu"
  if (wd === "Fri") return "fri"
  return null
}

/** X の公式ウェイト計算（半角1・全角2・URL23、上限280）。 */
export function countTweetWeight(text: string, url = SITE_URL): number {
  const body = url ? text.split(url).join("\u0000") : text
  let weight = 0
  for (const char of body) {
    weight += char === "\u0000" ? 23 : char.charCodeAt(0) <= 0x7f ? 1 : 2
  }
  return weight
}

export function buildAdminWeekdayXPost(day: AdminPostDay): AdminWeekdayXPostConfig {
  if (day === "thu") {
    const text = [
      "【木曜先行公開｜枠順確定前・AI暫定評価】",
      "今週の出走馬確定に伴い、枠順確定前の出馬表とAI暫定評価（◎〜×）を公開しました。",
      "金曜の枠順確定後に最終評価へ自動更新されます。",
      "",
      "▼ 翠蹄で今すぐ確認",
      SITE_URL,
      "#競馬予想 #データ競馬 #AI予想 #翠蹄",
    ].join("\n")
    return {
      day: "thu",
      badge: "木曜限定・管理者専用",
      deadlineNote: "日本時間 木曜23:59まで表示（日付変更で自動非表示）",
      buttonLabel: "木曜限定：枠順確定前・AI暫定評価をXに投稿",
      description: "サイトURL・枠順確定前AI暫定評価の案内文が入った状態でX投稿画面を開きます。",
      text,
      intentUrl: `https://twitter.com/intent/tweet?${new URLSearchParams({ text }).toString()}`,
    }
  }

  const text = [
    "【金曜・枠順確定｜本番出馬表＆AI全頭評価】",
    "今週の枠順・馬番が確定し、本番出馬表と最新AI全頭評価へ自動更新されました。",
    "波乱度診断・期待値評価まで全レース無料で閲覧できます。",
    "",
    "▼ 翠蹄で今すぐ確認",
    SITE_URL,
    "#競馬予想 #データ競馬 #AI予想 #翠蹄",
  ].join("\n")
  return {
    day: "fri",
    badge: "金曜限定・管理者専用",
    deadlineNote: "日本時間 金曜23:59まで表示（日付変更で自動非表示）",
    buttonLabel: "金曜限定：枠順確定・本番出馬表をXに投稿",
    description: "サイトURL・枠順確定＆本番出馬表の案内文が入った状態でX投稿画面を開きます。",
    text,
    intentUrl: `https://twitter.com/intent/tweet?${new URLSearchParams({ text }).toString()}`,
  }
}
