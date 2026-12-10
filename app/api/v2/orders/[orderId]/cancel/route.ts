// PATCH /api/v2/orders/[orderId]/cancel (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { cancelOrder } from "#server/controllers/order.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route();
export const POST = route();
export const PUT = route();
export const PATCH = route(verifyJWT, verifyShopUser, verifyOwner, cancelOrder);
export const DELETE = route();
