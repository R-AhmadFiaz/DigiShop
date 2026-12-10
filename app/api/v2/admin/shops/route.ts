// GET /api/v2/admin/shops (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { getAllShops } from "#server/controllers/admin.controller.ts";
import { verifyAdmin } from "#server/middleware/admin.middleware.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";

export const GET = route(verifyJWT, verifyAdmin, getAllShops);
export const POST = route();
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
