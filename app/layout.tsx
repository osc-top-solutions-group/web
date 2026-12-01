import type { Metadata } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import "./globals.css";
import SiteShell from "@/components/layout/SiteShell";
import { SITE_URL } from "@/lib/seo";
import { ENTORNO, ES_PRODUCCION } from "@/lib/entorno";

const montserrat = localFont({
  src: [
    { path: "./fonts/Montserrat-Variable.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/Montserrat-Variable-Italic.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-montserrat",
  display: "swap",
});

const inter = localFont({
  src: "./fonts/Inter-Variable.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  /* ── Title template — page titles auto-append " | OSC" ── */
  title: {
    default: "Integrador Tecnológico Infraestructura Crítica LATAM | OSC",
    template: "%s | OSC Top Solutions",
  },
  description:
    "OSC integra conectividad, ciberseguridad OT/IT y operaciones gestionadas en 16 países. ISO 27001 + IEC 62443 vigentes 2027. +500 clientes y +33,000 nodos operativos en América Latina.",
  keywords: [
    "integrador tecnológico infraestructura crítica LATAM",
    "ciberseguridad OT infraestructura crítica",
    "redes privadas 5G LATAM",
    "managed services NOC SOC LATAM",
    "digital twin infraestructura crítica",
    "ISO 27001 IEC 62443",
    "OSC Top Solutions",
  ].join(", "),
  authors: [{ name: "OSC Top Solutions Group" }],
  creator: "OSC Top Solutions Group",
  metadataBase: new URL(SITE_URL),
  alternates: {
    canonical: "/",
    languages: { "es-419": "/" },
  },
  icons: {
    icon: [{ url: "/favicon.png", type: "image/png" }],
    apple: [{ url: "/favicon.png", type: "image/png" }],
  },
  openGraph: {
    title: "Integrador Tecnológico Infraestructura Crítica LATAM | OSC",
    description:
      "OSC integra conectividad, ciberseguridad OT/IT y operaciones gestionadas en 16 países. ISO 27001 + IEC 62443. +500 clientes en América Latina.",
    type: "website",
    locale: "es_419",
    siteName: "OSC Top Solutions Group",
    url: SITE_URL,
    images: [
      {
        url: "/banner-1.jpg",
        width: 1200,
        height: 630,
        alt: "OSC Top Solutions — Integrador tecnológico para infraestructuras críticas en América Latina",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Integrador Tecnológico Infraestructura Crítica LATAM | OSC",
    description:
      "Conectividad, ciberseguridad OT/IT y operaciones gestionadas en 16 países. ISO 27001 + IEC 62443.",
    images: ["/banner-1.jpg"],
  },
  // QA no se indexa (además de la cabecera X-Robots-Tag que pone proxy.ts).
  robots: ES_PRODUCCION
    ? {
        index: true,
        follow: true,
        googleBot: { index: true, follow: true, "max-image-preview": "large" },
      }
    : { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`h-full antialiased ${montserrat.variable} ${inter.variable}`}>
      <head>
        {/* Google Tag Manager + GA4: archivo externo del propio dominio para
            evitar scripts inline en la CSP (script-src 'self').
            Solo en producción: las visitas de QA no deben contaminar la analítica. */}
        {ES_PRODUCCION && (
          <>
            <Script
              id="analytics-init"
              strategy="afterInteractive"
              src="/js/analytics-init.js"
            />
            <Script
              async
              strategy="afterInteractive"
              src="https://www.googletagmanager.com/gtag/js?id=G-WYRMMQVMJZ"
            />
          </>
        )}
      </head>
      <body
        className="min-h-full flex flex-col bg-[#1A1A1A] text-white font-sans"
        data-entorno={ENTORNO}
      >
        {/* Google Tag Manager (noscript) */}
        {ES_PRODUCCION && (
          <noscript>
            <iframe
              src="https://www.googletagmanager.com/ns.html?id=GTM-WD44GWZQ"
              height="0"
              width="0"
              style={{ display: "none", visibility: "hidden" }}
            />
          </noscript>
        )}
        <SiteShell>{children}</SiteShell>
      </body>
    </html>
  );
}
