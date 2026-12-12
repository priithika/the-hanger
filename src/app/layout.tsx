import type { Metadata, Viewport } from "next";
import { nunito, pacifico } from "./fonts";
import "./globals.css";

const siteUrl =
  process.env.APP_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: "the hanger", template: "%s · the hanger" },
  description: "Your wardrobe, beautifully digitised. Two closets, one home.",
  appleWebApp: { capable: true, title: "the hanger", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#FFF8F2",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${nunito.variable} ${pacifico.variable}`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
