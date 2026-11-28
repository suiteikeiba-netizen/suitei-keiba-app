import Script from "next/script"

/** `NEXT_PUBLIC_GA_ID` が `G-` で始まる測定IDのときだけ GA4 を読み込む。 */
export function GoogleAnalytics() {
  const gaId = process.env.NEXT_PUBLIC_GA_ID?.trim() ?? ""
  if (!/^G-[A-Z0-9]+$/i.test(gaId)) return null
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
      <Script id="ga4" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}');`}
      </Script>
    </>
  )
}
