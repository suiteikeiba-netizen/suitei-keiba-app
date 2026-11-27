import type { Metadata } from "next";
import "./globals.css";

const title = "翠蹄（SUITEI TURF LAB）｜競馬データで、勝ちを導く。";
const description =
  "PCI・スピード指数・持ちタイムなど15指標分析＆全頭一括スコア・重賞掲示板。過去成績データから期待値の高い馬を導き出す競馬データ分析ツール。";
const ogImage = {
  url: "/header.jpg",
  width: 1024,
  height: 384,
  alt: "SUITEI TURF LAB 翠蹄。競馬データで、勝ちを導く。",
  type: "image/jpeg",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://suitei-keiba-app.vercel.app"),
  title,
  description,
  openGraph: {
    title,
    description,
    url: "https://suitei-keiba-app.vercel.app",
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
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
