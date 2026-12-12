import type { Metadata, Viewport } from "next";
import { appUrl } from "@/lib/app-url";
import { nunito, pacifico } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl()),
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
