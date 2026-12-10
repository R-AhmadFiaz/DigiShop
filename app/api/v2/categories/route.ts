// GET /api/v2/categories (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { getCategories } from "#server/controllers/category.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyShopUser } from "#server/middleware/role.middleware.ts";
import { checkSubscription } from "#server/middleware/subscription.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, checkSubscription, getCategories);
export const POST = route();
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
