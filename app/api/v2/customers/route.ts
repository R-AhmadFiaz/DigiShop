// GET /api/v2/customers (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { getCustomers } from "#server/controllers/customer.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, getCustomers);
export const POST = route();
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
