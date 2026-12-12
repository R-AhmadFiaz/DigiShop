"use client";

import dynamic from "next/dynamic";

// The SPA uses window, localStorage and BrowserRouter, so it renders only in
// the browser, as it did under Vite.
const Spa = dynamic(() => import("./spa.tsx"), { ssr: false });

export function ClientApp() {
  return (
    <div id="root">
      <Spa />
    </div>
  );
}
