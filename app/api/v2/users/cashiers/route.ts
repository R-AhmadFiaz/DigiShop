// GET /api/v2/users/cashiers (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { listCashiers } from "#server/controllers/user.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, verifyOwner, listCashiers);
export const POST = route();
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
