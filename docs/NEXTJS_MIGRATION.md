# DigiShop: Express + Vite to Next.js migration report

**Branch:** `nextjs-migration`. **Rollback target:** `main` at `40b71c7`, which holds the Express backend and the Vite frontend.

**Status:** all four phases are complete. Nothing is committed for Phase 4, nothing is pushed, nothing is deployed.

## Result

- **One app:** a single Next.js 16.5.1 application (App Router, Turbopack, `next start`) serves the React SPA and the `/api/v2` API on one origin.
- **Unchanged:** all 116 Express endpoints, the 22 Mongoose model files (24 models), the 16 controllers, the security middleware and the accounting and reporting logic.
  - They are byte-identical to the Express originals apart from import lines.
  - Tests enforce this against commit `40b71c7`.
- **UI:** unchanged.

## What replaced Express

| Express piece | Next.js replacement |
|---|---|
| `express()` routers (116 method+path registrations) | 106 `app/api/v2/**/route.ts` files using `server/http/route.ts` (Express-style req/res/next chain) |
| `cors` | `proxy.ts` + `server/http/cors.ts` (same `CORS_ORIGIN \|\| '*'`, credentials) |
| `cookie-parser`, `express.json/urlencoded` (16 kb) | `server/http/request.ts` (same limits, `qs` parsing) |
| `express-rate-limit` | `server/http/rateLimit.ts` (same windows, limits, headers and messages) |
| `multer` | `server/http/upload.ts` (same limits, MIME filters, error codes) |
| central error handler | `server/http/route.ts` (same status/message rules, production hiding) |
| `index.ts` connect-then-listen | `instrumentation.ts` + `server/db/startup.ts` |
| `createAdmin.ts` | `scripts/create-admin.mjs` (`npm run create-admin`) |
| Vite SPA + `vercel.json` rewrite | `app/[[...slug]]` (client-only React Router SPA), `public/` assets, service worker |
| `VITE_API_BASE_URL` | same-origin `/api/v2` in `frontend/src/api/client.js` |

## Phase 4 changes

### Removed

- **The Express backend (`backend/`):** 125 tracked files, including `src/`, `tests/`, `package.json`, its lockfile, `tsconfig`, prettier config and `.env.example`.
  - The dependencies removed with it are `express`, `cors`, `cookie-parser`, `express-rate-limit`, `multer`, `dotenv`, `tsx`, `prettier`, `@types/express`, `@types/cors`, `@types/cookie-parser`, `@types/express-rate-limit` and `@types/multer`.
  - None of these were root dependencies, so the root `package-lock.json` is unchanged.
- **`scripts/run.cjs`** and the `legacy:*` npm scripts, which ran the separate frontend and backend.
- **`frontend/vercel.json` and `frontend/.env.example`:** the Vercel SPA rewrite and `VITE_API_BASE_URL`, neither of which is used any more.

### Kept on purpose

- **`backend/.env`:** your local, Git-ignored file. It was left in place, unread and untouched.
- **The untracked Express build:** `dist/` and `node_modules/` are in the Git-ignored `.migration-local/express-backend-backup/`, along with a copy of the removed files. Delete that folder when you no longer need it.
- **`frontend/`'s Vite tooling** (`package.json`, `vite.config.js`, `index.html`, `src/main.jsx`): the frontend unit tests and the Chrome harnesses use it.

### Moved or preserved

- **The Express backend tests:** they already ran from `tests/server/legacy/` against the route handlers since Phase 2.
- **The two real-database browser runners:** moved to `tests/server/integration/`.
  - They now import the migrated server code and serve the built SPA and `/api` on one origin.
  - `frontend/tests/business-workflows.mjs` and `pos-viewport-browser.mjs` read them from there.
- **The backend business notes** (accounting activation, business accounts, invoice adjustments, references and others): moved to `docs/backend-notes/`.

### Updated

- **Fidelity tests (`tests/server/foundation.test.mjs`, `port-fidelity.test.mjs`):** they read the Express originals from Git at `40b71c7` through `tests/server/support/express-reference.mjs`, instead of from `backend/`.
- **Frontend unit tests (`customer-history.test.js`, `invoice.test.js`):** their server-side assertions now read `server/` and the Next route files, instead of `backend/src`.
- **Chrome harnesses (`browser-smoke.mjs`, `smart-review-browser.mjs`):** they intercept the API on the page's own origin, since the SPA now calls the same-origin `/api/v2`.
- **Temporary uploads:** these move from `./public/temp` to `<os temp>/digishop-uploads` (`server/http/upload.ts`).
  - Express never served `backend/public`, but Next.js serves the root `public/` folder. A leftover temporary upload would have become publicly reachable after a restart.
  - Upload behaviour, limits and cleanup are otherwise unchanged.
  - `ai.test.mjs` and `predeployment.test.mjs` follow the new folder, and the latter keeps it isolated per test process.
- **Config and scripts:**
  - `package.json` scripts are now `dev`, `build`, `start`, `typecheck`, `test`, `test:server`, `test:frontend` and `create-admin`.
  - `next.config.ts` and `tsconfig.json` no longer reference `backend`.
- **Docs and deployment:** `.env.example` and `README.md` are rewritten, and `render.yaml` (a Render Blueprint) is added.

## Verification

Everything below ran with the Express backend absent from the working tree. It used only local disposable MongoDB replica sets; Atlas was never contacted.

| Check | Result |
|---|---|
| Server tests (`npm run test:server`), including the replica-set suites | **479/479 pass**, 0 skipped |
| Frontend unit tests | **217/217 pass** (39 files) |
| `tsc --noEmit` | exit 0 |
| `next build` | exit 0, compiled without warnings |
| Live UI suite (97 checks, headless Chrome on `next start` + fresh local replica set) | **97/97 pass** |
| Live security and transaction checks (`next start`, production mode) | **41/41 pass** |
| Chrome harnesses (20 runs covering the 21 files) | 5 pass, 15 fail. Identical to the pre-migration Vite/Express baseline, failing at the same step. |

The live security and transaction checks covered:

- **Auth:** missing and forged tokens are refused. Cookies are HttpOnly and Secure, and the login response contains no secrets.
- **Authorisation:**
  - The subscription gate blocks shop access.
  - Admin and shop roles are separated.
  - Cashiers are denied owner-only actions.
- **Sessions:** the refresh token rotates. Logout clears the cookies and revokes the refresh token.
- **Uploads:** avatars go to the local Cloudinary stand-in. Non-images and files over 5 MB are rejected. No temporary files remain, and nothing is written under `public/`.
- **Transactions:** a sale is committed through a MongoDB transaction (`serverStatus` committed count increments).
  - An oversold sale is rejected with stock, orders and stock logs unchanged.
  - A good sale updates stock and stock logs atomically.
- **CORS:** a foreign origin is not echoed back.
- **Login rate limit:** the 6th attempt in 15 minutes returns 429 with `X-RateLimit-*` and `Retry-After`, even with the right password.

### The 15 Chrome harness runs that already failed before the migration

These fail on the pre-migration code too, because the tests expect older UI text and focus behaviour:

| Harness | Failing step |
|---|---|
| `browser-smoke.mjs` | waits for the text "No suppliers found." |
| `navigation-focus-browser.mjs` | expects focus on "Pay supplier" |
| `purchases-disclosure-browser.mjs` | expects focus on "Pay supplier" |
| `supplier-payment-keyboard.mjs` | expects focus on "Pay supplier" |
| `supplier-payment-browser.mjs` | expects focus on "Purchase orders" |
| `pos-viewport-browser.mjs` | waits for `.pos-search-panel` |
| `business-workflows.mjs` with no flag, and with `--purchases`, `--reports`, `--supplier-search`, `--keyboard`, `--navigation`, `--unified`, `--screenshots` (8 runs) | "Confirm and record" button. The earlier step (cookie login, supplier creation UI, category/product APIs) passes. |
| `business-workflows.mjs --invoices` | waits for `.product-result:not(:disabled)` |

`smart-review-browser.mjs` and `supplier-payment-page-browser.mjs` are intermittent on the original code as well. They passed in the final runs.

## Deployment (Render)

See the README section *Deploying on Render*. In short:

- **Service:** one Node web service at the repository root.
- **Commands:** build with `npm ci && npm run build`, start with `npm start`. `next start` binds to `PORT` on all interfaces.
- **Node and health check:** Node 24, health check path `/login`.
- **Environment:** copy the environment variables from the current Express service.
  - `ACCESS_TOKEN_EXPIRY`, `REFRESH_TOKEN_EXPIRY` and `OPENAI_API_KEY` must also be available at build time.
  - Set `CORS_ORIGIN` to the new service's URL.

## Remaining risks

1. **The process always runs with `NODE_ENV=production`.** If the current Render Express service does not set `NODE_ENV=production`, behaviour changes on cutover:
   - auth cookies become Secure;
   - the login limit drops from 100 to 5 per 15 minutes per IP;
   - 500 messages are hidden;
   - accounting needs `BUSINESS_ACCOUNTING_ENABLED=true` **and** `BUSINESS_ACCOUNTING_PRODUCTION_ALLOWED=true`.

   Check the current service's settings before switching.
2. **The Vercel frontend has no API after a merge.** The SPA now uses the same-origin `/api/v2`, so a Vercel build of the merged code would serve a frontend with no API. Retire or redirect the Vercel project when switching over, or turn off its auto-deploy first.
3. **Rate limiting and the cached DB connection are per process,** in memory as in Express. Multiple Render instances would each count logins separately, as multiple Express instances did.
4. **The fidelity tests need Git history containing `40b71c7`.** A shallow clone, such as a CI default, fails them; they do not silently skip.
5. **15 Chrome harness runs fail, as they did before the migration.** They need updating for the redesigned UI. That is separate work and was not done here.
6. **The frontend keeps a second `node_modules` (`frontend/`) for its test tooling.** `next.config.ts` aliases `react-router` to the root copy, so the SPA uses one router instance.
7. **`frontend/.env` (local, ignored) still contains a `VITE_API_BASE_URL`,** which nothing reads any more. `backend/.env` remains locally. Neither is committed.

## Rollback

Redeploy `main` at `40b71c7` to the existing Render (Express) and Vercel (frontend) services. No database migration or data change was made, so the old deployment works against the same data.

Locally, `git restore backend` brings back the removed tracked files (or `git checkout main`). The ignored Express build is in `.migration-local/express-backend-backup/`.
