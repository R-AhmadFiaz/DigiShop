// GET /api/v2/orders/payment-accounts (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { getInvoicePaymentAccounts } from "#server/controllers/invoiceAdjustment.controller.ts";
import { updateQuotationToInvoice } from "#server/controllers/order.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, getInvoicePaymentAccounts);
export const POST = route();
export const PUT = route();
export const PATCH = route({fixed: {quotationId: "payment-accounts"}}, verifyJWT, verifyShopUser, updateQuotationToInvoice);
export const DELETE = route();
