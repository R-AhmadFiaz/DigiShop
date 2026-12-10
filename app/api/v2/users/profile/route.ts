// PATCH /api/v2/users/profile (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { updateProfile } from "#server/controllers/user.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";

export const GET = route();
export const POST = route();
export const PUT = route();
export const PATCH = route(verifyJWT, updateProfile);
export const DELETE = route();
