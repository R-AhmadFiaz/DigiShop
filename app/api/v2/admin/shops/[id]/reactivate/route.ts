// PATCH /api/v2/admin/shops/[id]/reactivate (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { reactivateShop } from "#server/controllers/admin.controller.ts";
import { verifyAdmin } from "#server/middleware/admin.middleware.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";

export const GET = route();
export const POST = route();
export const PUT = route();
export const PATCH = route(verifyJWT, verifyAdmin, reactivateShop);
export const DELETE = route();
