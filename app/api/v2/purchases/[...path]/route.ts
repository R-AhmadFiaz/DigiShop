// Unknown /purchases paths: the router's checks run first, then Express 404
import { route } from "#server/http/route.ts";
import { verifyJWT } from "#server/middleware/auth.middleware.ts";
import { verifyOwner, verifyShopUser } from "#server/middleware/role.middleware.ts";

export const GET = route(verifyJWT, verifyShopUser, verifyOwner);
export const POST = route(verifyJWT, verifyShopUser, verifyOwner);
export const PUT = route(verifyJWT, verifyShopUser, verifyOwner);
export const PATCH = route(verifyJWT, verifyShopUser, verifyOwner);
export const DELETE = route(verifyJWT, verifyShopUser, verifyOwner);
