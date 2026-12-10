// POST /api/v2/orders/quotation (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { createQuotation, getInvoice, updateQuotationToInvoice } from "#server/controllers/order.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route({fixed: {orderId: "quotation"}}, verifyJWT, verifyShopUser, verifyOwner, getInvoice);
export const POST = route(verifyJWT, verifyShopUser, createQuotation);
export const PUT = route();
export const PATCH = route({fixed: {quotationId: "quotation"}}, verifyJWT, verifyShopUser, updateQuotationToInvoice);
export const DELETE = route();
