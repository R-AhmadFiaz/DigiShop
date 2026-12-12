import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
// Same global styles, in the same order, as frontend/src/main.jsx.
import "bootstrap/dist/css/bootstrap.min.css";
import "../frontend/src/styles.css";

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
