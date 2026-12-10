// POST /api/v2/users/register (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { registerUser } from "#server/controllers/user.controller.ts";
import { upload } from "#server/middleware/multer.middleware.ts";
import { registrationLimiter } from "#server/middleware/rateLimiter.middleware.ts";

export const GET = route();
export const POST = route(registrationLimiter, upload.single("avatar"), registerUser);
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
