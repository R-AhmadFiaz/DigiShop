// GET /api/v2/products/search-product (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { searchProduct, updateProduct } from "#server/controllers/product.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, searchProduct);
export const POST = route();
export const PUT = route();
export const PATCH = route({fixed: {id: "search-product"}}, verifyJWT, verifyShopUser, verifyOwner, updateProduct);
export const DELETE = route();
