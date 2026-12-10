// POST /api/v2/categories/create-category (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { createCategory } from "#server/controllers/category.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";
import { checkSubscription } from "#server/middleware/subscription.middleware.ts";

export const GET = route();
export const POST = route(verifyJWT, verifyShopUser, verifyOwner, checkSubscription, createCategory);
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
