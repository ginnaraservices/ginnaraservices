import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ToastProvider } from "@/components/common/Toast";
import { WhatsAppFloat } from "@/components/common/WhatsApp";
import { AuthSync } from "@/components/common/AuthSync";
import { SITE_URL } from "@/lib/site";
import { JsonLd } from "@/components/common/JsonLd";
import { siteSchema } from "@/lib/schema";

// Fonts are bundled locally (no Google Fonts request at build/start)
const body = localFont({ src: "./fonts/work-sans-latin-wght-normal.woff2", variable: "--font-body-src", weight: "100 900", display: "swap" });
const display = localFont({
  src: [
    { path: "./fonts/bricolage-grotesque-latin-600-normal.woff2", weight: "600" },
    { path: "./fonts/bricolage-grotesque-latin-700-normal.woff2", weight: "700" },
    { path: "./fonts/bricolage-grotesque-latin-800-normal.woff2", weight: "800" },
  ],
  variable: "--font-display-src",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  openGraph: { type: "website", siteName: "Ginnara Cleaning Service", locale: "en_GB" },
  twitter: { card: "summary_large_image" },
  title: {
    default: "Ginnara Cleaning Service London — home & office cleaning",
    template: "%s | Ginnara Cleaning",
  },
  icons: { icon: "/ginnara-logo.webp", apple: "/ginnara-logo.webp" },
  description: "Book trusted home and office cleaners in London online. Regular cleaning from £17.50/hr, deep cleaning, Airbnb, move-in/move-out and event cleaning.",
};

export const viewport: Viewport = {
  themeColor: "#1f3f78",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className={`${body.variable} ${display.variable} antialiased`}>
      <body className="min-h-dvh">
        <ToastProvider>
          <JsonLd data={siteSchema()} />
          <AuthSync />
          {children}
          <WhatsAppFloat />
        </ToastProvider>
      </body>
    </html>
  );
}
