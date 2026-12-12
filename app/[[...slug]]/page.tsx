import { ClientApp } from "./client-app.tsx";

// Every non-API path serves the existing React Router SPA (frontend/src),
// the way frontend/vercel.json rewrote every path to index.html.
export default function Page() {
  return <ClientApp />;
}
