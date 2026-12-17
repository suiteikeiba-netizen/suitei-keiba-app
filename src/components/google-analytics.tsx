import Script from "next/script"

const FALLBACK_GA_ID = "G-PHE1T1R2P2"

/** 環境変数が無い、または測定IDの形式でないときはフォールバックIDで GA4 を読み込む。 */
export function GoogleAnalytics() {
  const configured = (process.env.NEXT_PUBLIC_GA_ID || FALLBACK_GA_ID).trim()
  const gaId = /^G-[A-Z0-9]+$/i.test(configured) ? configured : FALLBACK_GA_ID
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
      <Script id="ga4" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}');`}
      </Script>
    </>
  )
}
