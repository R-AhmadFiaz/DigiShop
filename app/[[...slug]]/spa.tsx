"use client";

// Same tree as frontend/src/main.jsx; the CSS is imported in app/layout.tsx.
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "../../frontend/src/auth/AuthContext.jsx";
import App from "../../frontend/src/App.jsx";

if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
  const register = () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      console.warn("DigiShop installation support is unavailable.");
    });
  };
  // This module loads after the page, so the load event may already have fired.
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
}

export default function Spa() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  );
}
