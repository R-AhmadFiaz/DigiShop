// POST /api/v2/orders/[orderId]/cancellations/preview (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { invoicePreview } from "#server/controllers/invoiceAdjustment.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route();
export const POST = route(verifyJWT, verifyShopUser, verifyOwner, invoicePreview('CANCELLATION'));
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
