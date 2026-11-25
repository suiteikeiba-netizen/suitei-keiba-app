import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "翠蹄 | 競馬データ分析",
  description:
    "コース、ラップ、血統、ローテ、騎手、人気を6つの条件に分けて絞り込み、勝率と回収率を読む競馬データ分析のプロトタイプ。",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
