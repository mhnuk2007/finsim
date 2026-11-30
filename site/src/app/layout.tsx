import type { Metadata } from "next";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SITE_SUBTITLE, SITE_TAGLINE, SITE_URL } from "@/lib/site-config";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `FinSim: ${SITE_TAGLINE}`,
    template: "%s | FinSim",
  },
  description: SITE_SUBTITLE,
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: "FinSim",
    title: `FinSim: ${SITE_TAGLINE}`,
    description: SITE_SUBTITLE,
  },
  twitter: {
    card: "summary_large_image",
    title: `FinSim: ${SITE_TAGLINE}`,
    description: SITE_SUBTITLE,
  },
  alternates: {
    canonical: "/",
  },
};

const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem("finsim-theme");var d=s?s==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="font-sans antialiased min-h-screen flex flex-col">
        <SiteHeader />
        <div className="flex-1">{children}</div>
        <SiteFooter />
      </body>
    </html>
  );
}
