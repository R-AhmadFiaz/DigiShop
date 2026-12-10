// GET /api/v2/orders/sales-summary (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { getSalesSummary } from "#server/controllers/invoiceAdjustment.controller.ts";
import { updateQuotationToInvoice } from "#server/controllers/order.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, verifyOwner, getSalesSummary);
export const POST = route();
export const PUT = route();
export const PATCH = route({fixed: {quotationId: "sales-summary"}}, verifyJWT, verifyShopUser, updateQuotationToInvoice);
export const DELETE = route();
