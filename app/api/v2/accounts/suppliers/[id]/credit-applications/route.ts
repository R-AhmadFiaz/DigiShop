// POST /api/v2/accounts/suppliers/[id]/credit-applications (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { businessAccounts } from "#server/controllers/businessAccounts.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, verifyOwner);
export const POST = route(verifyJWT, verifyShopUser, verifyOwner, businessAccounts('supplierCreditApplication'));
export const PUT = route(verifyJWT, verifyShopUser, verifyOwner);
export const PATCH = route(verifyJWT, verifyShopUser, verifyOwner);
export const DELETE = route(verifyJWT, verifyShopUser, verifyOwner);
