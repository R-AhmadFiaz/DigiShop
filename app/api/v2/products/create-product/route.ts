// POST /api/v2/products/create-product (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { createProduct, updateProduct } from "#server/controllers/product.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";
import { checkSubscription } from "#server/middleware/subscription.middleware.ts";

export const GET = route();
export const POST = route(verifyJWT, verifyShopUser, verifyOwner, checkSubscription, createProduct);
export const PUT = route();
export const PATCH = route({fixed: {id: "create-product"}}, verifyJWT, verifyShopUser, verifyOwner, updateProduct);
export const DELETE = route();
