// PATCH /api/v2/orders/[orderId]/customer-display-name (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { correctInvoiceCustomerDisplayName } from "#server/controllers/invoiceCustomerName.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route();
export const POST = route();
export const PUT = route();
export const PATCH = route(verifyJWT, verifyShopUser, verifyOwner, correctInvoiceCustomerDisplayName);
export const DELETE = route();
