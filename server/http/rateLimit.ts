// In-memory rate limiting with the behavior of express-rate-limit 8.7.0 (MemoryStore, key per
// client IP with IPv6 /56 subnets, legacy X-RateLimit-* or IETF draft-8 headers, Retry-After, 429).
// State lives on globalThis so every route bundle in the server process shares one counter.
import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";
import type { ApiRequest, ApiResponse, NextFunction } from "./types.ts";

type Client = { totalHits: number; resetTime: Date };
type Options = {
    windowMs: number;
    limit: number;
    message?: unknown;
    standardHeaders?: "draft-8";
    legacyHeaders?: boolean;
    keyGenerator?: (req: ApiRequest) => string;
};

class MemoryStore {
    previous = new Map<string, Client>();
    current = new Map<string, Client>();
    private windowMs: number;
    constructor(windowMs: number) {
        this.windowMs = windowMs;
        const interval = setInterval(() => { this.previous = this.current; this.current = new Map(); }, windowMs);
        interval.unref?.();
    }
    private reset(client: Client, now = Date.now()) { client.totalHits = 0; client.resetTime.setTime(now + this.windowMs); return client; }
    private client(key: string): Client {
        const current = this.current.get(key);
        if (current) return current;
        const client = this.previous.get(key) ?? this.reset({ totalHits: 0, resetTime: new Date() });
        this.previous.delete(key);
        this.current.set(key, client);
        return client;
    }
    increment(key: string): Client {
        const client = this.client(key);
        const now = Date.now();
        if (client.resetTime.getTime() <= now) this.reset(client, now);
        client.totalHits++;
        return client;
    }
    resetKey(key: string) { this.current.delete(key); this.previous.delete(key); }
}

function parseIPv6(ip: string): { groups: number[]; dotted: boolean } | null {
    let address = ip.split("%")[0]!;
    let tail: number[] = [];
    const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address);
    if (v4) {
        const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
        tail = [(a << 8) | b, (c << 8) | d];
        address = address.slice(0, v4.index);
        if (address.endsWith(":") && !address.endsWith("::")) address = address.slice(0, -1);
    }
    const [head = "", rest] = address.split("::");
    const left = head ? head.split(":") : [];
    const right = rest ? rest.split(":") : [];
    const missing = 8 - tail.length - left.length - right.length;
    if (missing < 0 || (rest === undefined && missing !== 0)) return null;
    const groups = [...left, ...Array<string>(rest === undefined ? 0 : missing).fill("0"), ...right].map(part => parseInt(part, 16));
    return { groups: [...groups, ...tail], dotted: tail.length > 0 };
}

/** Same result as express-rate-limit's ipKeyGenerator (checked against it in tests). */
export function ipKey(ip: string, subnet = 56): string {
    if (!isIPv6(ip)) return ip;
    const parsed = parseIPv6(ip);
    if (!parsed) return ip;
    const { groups, dotted } = parsed;
    const zeroPrefix = groups.slice(0, 5).every(group => group === 0);
    // IPv4-mapped addresses, and IPv4-compatible ones written in dotted form, keep their IPv4 key.
    if (zeroPrefix && (groups[5] === 0xffff || (dotted && groups[5] === 0))) {
        const high = groups[6]!, low = groups[7]!;
        return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
    }
    const masked = groups.map((group, index) => {
        const keep = Math.min(16, Math.max(0, subnet - index * 16));
        return keep === 16 ? group : keep === 0 ? 0 : group & (0xffff << (16 - keep)) & 0xffff;
    }).map(group => group.toString(16));
    let bestStart = -1, bestLength = 0;
    for (let i = 0; i < 8;) {
        if (masked[i] !== "0") { i++; continue; }
        let j = i;
        while (j < 8 && masked[j] === "0") j++;
        if (j - i > bestLength) { bestStart = i; bestLength = j - i; }
        i = j;
    }
    const form = bestLength < 2 ? masked.join(":")
        : `${masked.slice(0, bestStart).join(":")}::${masked.slice(bestStart + bestLength).join(":")}`;
    return `${form}/${subnet}`;
}

function windowName(limit: number, windowMs: number) {
    const seconds = windowMs / 1e3, minutes = windowMs / 6e4, hours = windowMs / 36e5, days = windowMs / 864e5;
    const duration = seconds < 60 ? `${seconds}sec` : minutes < 60 ? `${minutes}min`
        : hours < 24 ? `${hours}hr${hours > 1 ? "s" : ""}` : `${days}day${days > 1 ? "s" : ""}`;
    return `${limit}-in-${duration}`;
}

const stores = ((globalThis as typeof globalThis & { __digishopRateLimits?: Map<string, MemoryStore> }).__digishopRateLimits ??= new Map());

export type RateLimiter = ((req: ApiRequest, res: ApiResponse, next: NextFunction) => void) & { resetKey(key: string): void };

/** @param name a stable name so every route using this limiter shares one counter. */
export function rateLimit(name: string, options: Options): RateLimiter {
    const { windowMs, limit } = options;
    const message = options.message ?? "Too many requests, please try again later.";
    const legacyHeaders = options.legacyHeaders ?? true;
    let existing = stores.get(name);
    if (!existing) { existing = new MemoryStore(windowMs); stores.set(name, existing); }
    const store = existing;
    const limiter = (req: ApiRequest, res: ApiResponse, next: NextFunction) => {
        const key = options.keyGenerator ? options.keyGenerator(req) : ipKey(req.ip);
        const client = store.increment(key);
        const info = { limit, used: client.totalHits, remaining: Math.max(limit - client.totalHits, 0), resetTime: client.resetTime, key };
        req.rateLimit = info;
        const resetSeconds = Math.max(0, Math.ceil((client.resetTime.getTime() - Date.now()) / 1e3));
        if (legacyHeaders) {
            res.setHeader("X-RateLimit-Limit", String(limit));
            res.setHeader("X-RateLimit-Remaining", String(info.remaining));
            res.setHeader("Date", new Date().toUTCString());
            res.setHeader("X-RateLimit-Reset", String(Math.ceil(client.resetTime.getTime() / 1e3)));
        }
        if (options.standardHeaders === "draft-8") {
            const partition = Buffer.from(createHash("sha256").update(key).digest("hex").slice(0, 12)).toString("base64");
            const policyName = windowName(limit, windowMs);
            res.append("RateLimit", `"${policyName}"; r=${info.remaining}; t=${resetSeconds}`);
            res.append("RateLimit-Policy", `"${policyName}"; q=${limit}; w=${Math.ceil(windowMs / 1e3)}; pk=:${partition}:`);
        }
        if (client.totalHits > limit) {
            if (legacyHeaders || options.standardHeaders) res.setHeader("Retry-After", String(resetSeconds));
            res.status(429).send(message);
            return;
        }
        next();
    };
    return Object.assign(limiter, { resetKey: (key: string) => store.resetKey(key) });
}
