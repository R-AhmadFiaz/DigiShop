import { rateLimit } from "../http/rateLimit.ts";

// Same limits and messages as the Express backend (legacy X-RateLimit-* headers, as before).
const loginLimiter = rateLimit("login", {
    windowMs: 15 * 60 * 1000,
    limit: process.env.NODE_ENV === "production" ? 5 : 100,
    message: 'Too many Login attampts, Try Again'
})

export {loginLimiter}

export const registrationLimiter = rateLimit("registration", {
    windowMs: 60 * 60 * 1000,
    limit: 10,
    message: {success: false, message: 'Too many registration attempts. Please try again later.'}
})

export const refreshLimiter = rateLimit("refresh", {
    windowMs: 15 * 60 * 1000,
    limit: 120,
    message: {success: false, message: 'Too many session refresh attempts. Please try again later.'}
})
