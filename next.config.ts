import type { NextConfig } from "next";

const cloudflareBuild = process.env.OPENNEXT_CLOUDFLARE === "1"

const nextConfig: NextConfig = {
  /* config options here */
  images: {
    localPatterns: [
      { pathname: "/images/blog/category-*.webp", search: "?v=20261203" },
      { pathname: "**", search: "" },
    ],
  },
  // 新サーバーでは画面部品の記憶機能が未対応のためオフ。配信の記憶・裏側計算の記憶・公開後予熱で高速化する。
  cacheComponents: !cloudflareBuild,
  partialPrefetching: !cloudflareBuild,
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
