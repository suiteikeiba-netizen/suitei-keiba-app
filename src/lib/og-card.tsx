import { ImageResponse } from "next/og"

export const OG_SIZE = { width: 1200, height: 630 }
export const OG_ALT = "翠蹄 SUITEI TURF LAB｜15以上の専門指標×全頭一括スコア×重賞予想掲示板"
export const OG_CONTENT_TYPE = "image/png"

const FONT_URL = "https://cdn.jsdelivr.net/fontsource/fonts/noto-sans-jp@5.2.8/japanese-700-normal.ttf"

let fontData: Promise<ArrayBuffer> | null = null

function loadFont() {
  fontData ??= fetch(FONT_URL).then((response) => {
    if (!response.ok) throw new Error("OGP用のフォントを取得できませんでした")
    return response.arrayBuffer()
  })
  return fontData
}

export async function createOgImage() {
  const font = await loadFont()
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "68px 80px",
          background: "linear-gradient(145deg, #102e27 0%, #1b5344 52%, #0c241e 100%)",
          color: "#f7f4ea",
        }}
      >
        <div
          style={{
            display: "flex",
            fontFamily: "NotoSansJP",
            fontSize: 22,
            letterSpacing: 7,
            color: "#e4cf8a",
          }}
        >
          SUITEI TURF LAB
        </div>
        <div
          style={{
            display: "flex",
            marginTop: 12,
            fontFamily: "NotoSansJP",
            fontSize: 112,
            lineHeight: 1,
          }}
        >
          翠蹄
        </div>
        <div
          style={{
            display: "flex",
            marginTop: 28,
            width: 132,
            height: 4,
            background: "#e4cf8a",
          }}
        />
        <div
          style={{
            display: "flex",
            marginTop: 28,
            maxWidth: 980,
            fontFamily: "NotoSansJP",
            fontSize: 40,
            lineHeight: 1.45,
          }}
        >
          翠蹄 SUITEI TURF LAB｜15以上の専門指標×全頭一括スコア×重賞予想掲示板
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        {
          name: "NotoSansJP",
          data: font,
          style: "normal",
          weight: 700,
        },
      ],
    }
  )
}
