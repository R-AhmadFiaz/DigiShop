import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

// Same head values as frontend/index.html.
export const metadata: Metadata = {
  title: "DigiShop",
  icons: { icon: "/digishop-logo.png" },
  manifest: "/manifest.webmanifest",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0F766E" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-bs-theme="light">
      <body>{children}</body>
    </html>
  );
}
