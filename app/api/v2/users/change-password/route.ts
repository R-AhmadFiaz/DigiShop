// POST /api/v2/users/change-password (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { changePassword } from "#server/controllers/user.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";

export const GET = route();
export const POST = route(verifyJWT, changePassword);
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
