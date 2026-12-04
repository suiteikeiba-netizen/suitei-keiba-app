import type { Metadata } from "next"
import { GoogleAnalytics } from "@/components/google-analytics"
import { SITE_URL } from "@/lib/share"
import "./globals.css"

const title = "翠蹄 -SUITEI TURF LAB- | 本格競馬データ分析・AI全頭一括評価"
const description =
  "PCI・スピード指数など15以上の指標で過去成績を即集計し、出走馬を全頭一括スコア化。期待値・回収率・波乱度までわかる本格競馬データ分析ラボ、翠蹄（SUITEI TURF LAB）。"
const ogImage = {
  url: "/og-image.png",
  width: 1024,
  height: 384,
  alt: "SUITEI TURF LAB 翠蹄。競馬データで、勝ちを導く。",
  type: "image/png",
}

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title,
  description,
  keywords: [
    "翠蹄",
    "SUITEI TURF LAB",
    "競馬",
    "競馬データ分析",
    "回収率",
    "勝率",
    "全頭評価",
    "AI予想",
    "PCI",
    "スピード指数",
    "JRA",
  ],
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  verification: { google: "3386Ix_GKMPrwccVqM6DiXyu8gELZ1aSz3B-71zycPk" },
  openGraph: {
    title,
    description,
    url: "/",
    siteName: "翠蹄",
    locale: "ja_JP",
    type: "website",
    images: [ogImage],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [ogImage],
  },
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{if(new URLSearchParams(location.search).get("tab")==="comments"){var s=document.createElement("style");s.id="board-direct";s.textContent="[data-page-root]{visibility:hidden}[data-board-pending]{visibility:visible!important;display:flex!important}";document.head.appendChild(s)}}catch(e){}',
          }}
        />
        {children}
      </body>
      <GoogleAnalytics />
    </html>
  )
}
