import { type Request, type Response, type NextFunction } from "express";
import { Shop } from "../models/shop.model.js";
import { apiError } from "../utils/apiError.js";
import { assertSubscriptionActive } from '../utils/standaloneMode.js';

export const checkSubscription = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    const { shopId } = req.user;

    const shop = await Shop.findById(shopId);

    if (!shop) {
        throw new apiError(404, "Shop not found");
    }

    assertSubscriptionActive(shop);

    next();
};
