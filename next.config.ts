import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native or Node-only server libraries load from node_modules at runtime instead of being bundled.
  serverExternalPackages: ["mongoose", "bcrypt", "cloudinary", "openai", "jsonwebtoken"],
  // The legacy Express backend and Vite frontend stay in the repository until the migration is verified.
  outputFileTracingExcludes: { "*": ["backend/**", "frontend/**"] },
  turbopack: {
    // frontend/src may sit next to its own legacy frontend/node_modules; the SPA must share the
    // root copy of the router with app/[[...slug]]/spa.tsx (one <BrowserRouter> context).
    resolveAlias: {
      "react-router-dom": "./node_modules/react-router-dom",
      "react-router": "./node_modules/react-router",
    },
  },
};

export default nextConfig;
