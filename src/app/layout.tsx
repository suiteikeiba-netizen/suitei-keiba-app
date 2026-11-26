import type { Metadata } from "next";
import "./globals.css";

const description = "翠蹄 SUITEI TURF LAB｜15以上の専門指標×全頭一括スコア×重賞予想掲示板"

export const metadata: Metadata = {
  metadataBase: new URL("https://suitei-keiba-app.vercel.app"),
  title: "翠蹄 | 競馬データ分析",
  description,
  openGraph: {
    title: "翠蹄 | 競馬データ分析",
    description,
    url: "https://suitei-keiba-app.vercel.app",
    siteName: "翠蹄",
    locale: "ja_JP",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "翠蹄 | 競馬データ分析",
    description,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
