// PATCH /api/v2/orders/[orderId]/status (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { updateOrderStatus } from "#server/controllers/order.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route();
export const POST = route();
export const PUT = route();
export const PATCH = route(verifyJWT, verifyShopUser, updateOrderStatus);
export const DELETE = route();
