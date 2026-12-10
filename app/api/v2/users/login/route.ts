// POST /api/v2/users/login (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { loginUser } from "#server/controllers/user.controller.ts";
import { loginLimiter } from "#server/middleware/rateLimiter.middleware.ts";

export const GET = route();
export const POST = route(loginLimiter, loginUser);
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
