import { apiError } from './apiError.js';

export const isStandaloneMode = (): boolean => process.env.DIGISHOP_MODE === 'standalone';

export const assertSubscriptionActive = (shop: {
    subscriptionActive?: boolean;
    subscriptionExpiry?: Date | null;
}): void => {
    if (isStandaloneMode()) return;
    if (!shop.subscriptionActive || !shop.subscriptionExpiry || shop.subscriptionExpiry <= new Date()) {
        throw new apiError(403, 'Subscription expired or inactive');
    }
};
