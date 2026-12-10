// GET /api/v2/accounts/partners/setup (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { capital } from "#server/controllers/capital.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, verifyOwner, capital('setup'));
export const POST = route(verifyJWT, verifyShopUser, verifyOwner);
export const PUT = route(verifyJWT, verifyShopUser, verifyOwner);
export const PATCH = route({fixed: {id: "setup"}}, verifyJWT, verifyShopUser, verifyOwner, capital('editPartner'));
export const DELETE = route(verifyJWT, verifyShopUser, verifyOwner);
