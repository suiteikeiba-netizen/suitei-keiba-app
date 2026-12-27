import type { NextConfig } from "next";

const vercelBuild = process.env.VERCEL === "1"

const nextConfig: NextConfig = {
  /* config options here */
  images: {
    localPatterns: [
      { pathname: "/images/blog/category-*.webp", search: "?v=20261203" },
      { pathname: "**", search: "" },
    ],
  },
  // 新サーバーでは画面部品の記憶機能が未対応のためオフ（Vercel環境のみ有効）。配信の記憶・裏側計算の記憶・公開後予熱で高速化する。
  cacheComponents: vercelBuild,
  partialPrefetching: vercelBuild,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
