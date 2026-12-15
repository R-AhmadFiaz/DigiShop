# DigiShop

DigiShop is one Next.js 16 application. It serves the React single-page app and the `/api/v2` backend on one origin, and it deploys as a single Node web service with `next start`.

It replaces the earlier pair: an Express/TypeScript API on Render and a Vite frontend on Vercel. The business logic, Mongoose models, financial and accounting rules and the UI are unchanged. See [docs/NEXTJS_MIGRATION.md](docs/NEXTJS_MIGRATION.md) for the migration report.

## Layout

```text
app/
  [[...slug]]/        every non-API path: the React Router SPA (client-only), as frontend/vercel.json rewrote to index.html
  api/v2/**/route.ts  106 route files serving the 116 Express endpoints (same paths, methods and responses)
  layout.tsx          html shell, metadata, Bootstrap + frontend/src/styles.css
server/
  models/             22 Mongoose model files (24 models), unchanged from Express
  controllers/        16 controllers, unchanged from Express apart from import lines
  middleware/         JWT, shop/subscription, role, admin, rate limiters, uploads
  utils/              accounting, reporting, references and other shared logic, unchanged
  http/               the replacements for Express: request/response adapters, CORS, rate limiting, multipart uploads
  db/                 cached MongoDB connection (MONGO_DB_URI + /inventory-store)
proxy.ts              CORS headers and preflight responses for /api/*
instrumentation.ts    connects to MongoDB once at server start (the Express index.ts behaviour)
frontend/src/         the SPA source (pages, components, api client using same-origin /api/v2)
frontend/tests/       frontend unit tests and headless-Chrome harnesses (use frontend/'s Vite tooling)
public/               icons, manifest, service worker, payment QR image
tests/server/         server tests: legacy/ (Express backend suites on the route handlers), integration/ (real-database browser runners), fidelity tests
scripts/              test runner, loopback network guard, create-admin utility
docs/                 migration report, earlier audits, backend-notes/ (business documentation from the Express backend)
render.yaml           Render Blueprint (optional)
```

## Requirements

Node 24 (`.nvmrc`; `engines` allows >=22.12) and npm 10+. MongoDB transactions need a replica set: use a disposable local replica set for development and tests, never the production Atlas cluster.

```powershell
npm ci
```

## Environment

Copy `.env.example` to `.env.local` (ignored by Git) and fill it in. Every variable is server-only (none starts with `NEXT_PUBLIC_`), so none reaches the browser.

| Variable | Required | Notes |
|---|---|---|
| `MONGO_DB_URI` | yes | Server address without a database name; `/inventory-store` is appended. |
| `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` | yes | JWT signing secrets. |
| `ACCESS_TOKEN_EXPIRY`, `REFRESH_TOKEN_EXPIRY` | yes, **also at build time** | For example `15m` and `7d`. `next build` loads the route modules, and they read these values. |
| `OPENAI_API_KEY` | yes, also at build time | Voice/AI questions. The OpenAI client is created when its module loads. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | for avatar uploads | Uploads wait in `<os temp>/digishop-uploads` and are deleted after they are sent. |
| `BUSINESS_ACCOUNTING_ENABLED`, `BUSINESS_ACCOUNTING_PRODUCTION_ALLOWED` | for accounting | Both `true` to allow accounting under `next start` (`NODE_ENV` is always `production` there). |
| `DIGISHOP_ENV`, `BUSINESS_ACCOUNTING_DEVELOPMENT_ENABLED` | development only | Development accounting needs `DIGISHOP_ENV=development` and `next dev`. |
| `CORS_ORIGIN` | recommended | The app is same-origin. Set this to the app's own URL so other sites never get a credentialed CORS allowance. When unset it is `*`, as in Express. |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | create-admin only | Used only by `npm run create-admin`. |
| `PORT` | set by Render | `next start` listens on it, on all interfaces. |

Next.js sets `NODE_ENV` itself: `production` for `next build` and `next start`, `development` for `next dev`. Under `production`, the code keeps Express's production behaviour:

- auth cookies are `Secure` and HttpOnly;
- logins are limited to 5 per 15 minutes per IP, successful attempts included;
- 500 error messages are hidden.

## Development

```powershell
npm run db:dev         # terminal 1: local MongoDB replica set on 127.0.0.1:27018 (data in .dev-db/)
npm run dev            # terminal 2: http://localhost:3000, pages and API, using that database
npm run create-admin   # creates the first ADMIN in the database MONGO_DB_URI names, if none exists
```

### Local database

Development never uses Atlas. The settings are split across three Git-ignored files, and Next.js picks the file for each mode:

| File | Loaded by | Holds |
|---|---|---|
| `.env.local` | every mode | shared settings (secrets, token expiry, Cloudinary, OpenAI…), but **no** `MONGO_DB_URI` |
| `.env.development.local` | `next dev` | `MONGO_DB_URI=mongodb://127.0.0.1:27018` |
| `.env.production.local` | `next build`, `next start` | the Atlas `MONGO_DB_URI` |

- **The code guard:** `next dev` also refuses any `mongodb+srv://` or non-loopback address before it connects. The server exits with "Refusing to connect", and the error never shows the address.
- **Why that matters:** connecting alone makes Mongoose create missing collections and indexes, so blocking the connection keeps development writes off Atlas.
- **Starting point:** the local database starts empty. Run `npm run create-admin` against it to get an admin user. Its `ADMIN_*` values come from `.env.local`, and `MONGO_DB_URI` comes from your shell, for example `$env:MONGO_DB_URI="mongodb://127.0.0.1:27018"`.
- **Cloudinary and OpenAI:** development still uses the real keys from `.env.local`, so uploads and AI calls in `next dev` reach those services.

## Build and test

```powershell
npm run typecheck
npm run build          # needs the build-time variables above
npm start              # production server on PORT (default 3000)
npm test               # server tests, then frontend unit tests
```

- **Server tests.** `npm run test:server` runs the tests with test secrets, an unreachable default database and a loopback-only network guard. Replica-set suites start their own disposable `mongod`, from `MONGOD_PATH` or the newest install under `C:/Program Files/MongoDB/Server`, and skip only when none is found.
- **Fidelity tests.** These compare the server code with the Express originals at commit `40b71c7`, read through Git, so they need a clone that has that history.
- **Frontend tests.** `npm run test:frontend` needs `npm --prefix frontend ci` once. On Windows, run it from a `C:\`-cased path, so React is not loaded twice.

The optional headless-Chrome harnesses in `frontend/tests/*.mjs` need Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`.
- **Mocked-API harnesses:** need the Vite dev server (`npm --prefix frontend run dev`).
- **`business-workflows.mjs` and `pos-viewport-browser.mjs`:** start their own disposable replica set and the migrated route handlers.

15 of the 20 harness runs already failed before the migration, on UI text and focus steps that the redesigned screens changed. See the migration report.

## Deploying on Render

The settings are the same whether you use the dashboard or `render.yaml`:

- **Runtime:** Node. Node version 24, via `NODE_VERSION=24` or `.nvmrc`.
- **Root directory:** the repository root (not `backend`).
- **Build command:** `npm ci && npm run build`.
- **Start command:** `npm start` (`next start`, which binds to `PORT`).
- **Health check path:** `/login`.
- **Environment:** every variable in the table above, copied from the current Express service. `CORS_ORIGIN` becomes the new service's own URL. Allow the Render service in Atlas network access.

The Vercel frontend is no longer needed. The SPA now calls the same-origin `/api/v2`, so a Vercel build from this code would have no API. Retire or redirect the Vercel project when you switch over.

Rollback: `main` at `40b71c7` still holds the Express backend and the Vite frontend. Redeploying it on the existing Render and Vercel services restores the previous setup. The database schema and data are unchanged by the migration.
