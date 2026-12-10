// POST /api/v2/users/refresh-token (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { refreshAccessToken } from "#server/controllers/user.controller.ts";
import { refreshLimiter } from "#server/middleware/rateLimiter.middleware.ts";

export const GET = route();
export const POST = route(refreshLimiter, refreshAccessToken);
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
