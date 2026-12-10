// POST /api/v2/orders/create-order (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { createOrder, getInvoice, updateQuotationToInvoice } from "#server/controllers/order.controller.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";
import { checkSubscription } from "#server/middleware/subscription.middleware.ts";

export const GET = route({fixed: {orderId: "create-order"}}, verifyJWT, verifyShopUser, verifyOwner, getInvoice);
export const POST = route(verifyJWT, verifyShopUser, checkSubscription, createOrder);
export const PUT = route();
export const PATCH = route({fixed: {quotationId: "create-order"}}, verifyJWT, verifyShopUser, updateQuotationToInvoice);
export const DELETE = route();
