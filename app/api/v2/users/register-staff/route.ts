// POST /api/v2/users/register-staff (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { createStaff } from "#server/controllers/user.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { upload } from "#server/middleware/multer.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route();
export const POST = route(verifyJWT, verifyShopUser, verifyOwner, upload.single("avatar"), createStaff);
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
