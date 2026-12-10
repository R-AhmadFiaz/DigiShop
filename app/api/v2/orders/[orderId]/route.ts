// GET, PATCH /api/v2/orders/[orderId] (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { getInvoice, updateQuotationToInvoice } from "#server/controllers/order.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, verifyOwner, getInvoice);
export const POST = route();
export const PUT = route();
export const PATCH = route({params: {quotationId: "orderId"}}, verifyJWT, verifyShopUser, updateQuotationToInvoice);
export const DELETE = route();
