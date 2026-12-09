import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native or Node-only server libraries load from node_modules at runtime instead of being bundled.
  serverExternalPackages: ["mongoose", "bcrypt", "cloudinary", "openai", "jsonwebtoken"],
  // The legacy Express backend and Vite frontend stay in the repository until the migration is verified.
  outputFileTracingExcludes: { "*": ["backend/**", "frontend/**"] },
};

export default nextConfig;
