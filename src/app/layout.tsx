import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DentGuard TW｜台灣牙醫診所 AI 廣告合規審查與排雷體檢系統",
  description:
    "專為台灣牙醫診所設計的醫療廣告合規預篩與排雷體檢引擎，內建 2026《醫療法》第 84 條修法、《再生醫療法》、牙科 TFDA 仿單對照與官網義務體檢。",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant-TW" data-font-scale="normal">
      <body className="min-h-screen overflow-x-hidden bg-[var(--surface)] text-base leading-relaxed text-[var(--ink)] antialiased selection:bg-[var(--accent-soft)] selection:text-[var(--accent-ink)]">
        <a href="#content" className="skip-link no-print">
          跳到主要內容
        </a>
        {children}
      </body>
    </html>
  );
}
