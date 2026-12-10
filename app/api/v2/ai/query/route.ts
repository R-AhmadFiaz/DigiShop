// POST /api/v2/ai/query (generated from the Express routes; other methods behave as Express did)
import { route } from "#server/http/route.ts";
import { aiQuery } from "#server/controllers/ai.controller.ts";
import { aiIpLimiter, aiUserLimiter } from "#server/middleware/aiRateLimiter.middleware.ts";
import { receiveAIInput } from "#server/middleware/aiUpload.middleware.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route();
export const POST = route(verifyJWT, verifyShopUser, aiIpLimiter, aiUserLimiter, receiveAIInput, aiQuery);
export const PUT = route();
export const PATCH = route();
export const DELETE = route();
