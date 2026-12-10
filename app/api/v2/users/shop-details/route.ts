// PATCH /api/v2/users/shop-details (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { updateShopDetails } from "#server/controllers/user.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route();
export const POST = route();
export const PUT = route();
export const PATCH = route(verifyJWT, verifyShopUser, verifyOwner, updateShopDetails);
export const DELETE = route();
