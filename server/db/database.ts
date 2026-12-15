import mongoose from "mongoose";
import dns from "node:dns";
import { DB_NAME } from "../constant.ts";

// Same as the Express backend: resolve Atlas SRV records through public DNS.
dns.setServers(["8.8.8.8", "8.8.4.4"]);

type Cache = { promise: Promise<typeof mongoose> | null };
const globalCache = globalThis as typeof globalThis & { __digishopMongo?: Cache };
// One connection per server process, reused across requests and dev hot reloads.
const cache: Cache = (globalCache.__digishopMongo ??= { promise: null });

/** The Express backend's database address: MONGO_DB_URI plus the existing database name. */
export function databaseUri(baseUri = process.env.MONGO_DB_URI): string {
    if (!baseUri) throw new Error("MONGO_DB_URI is not set");
    return `${baseUri}/${DB_NAME}`;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

/** Host names in a mongodb:// or mongodb+srv:// address (credentials, ports and options removed). */
export function databaseHosts(uri: string): string[] {
    const authority = uri.replace(/^mongodb(\+srv)?:\/\//i, "").split(/[/?]/)[0]!;
    return authority.slice(authority.lastIndexOf("@") + 1).split(",").map(host =>
        host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.replace(/:\d+$/, "")).map(host => host.toLowerCase());
}

/**
 * Local development safety: `next dev` (NODE_ENV=development) only connects to a MongoDB on this
 * machine, so it can never reach Atlas, where connecting alone would create collections and
 * indexes. The error names no address (it may contain credentials). Other modes are unaffected.
 */
export function assertDevelopmentDatabase(uri: string, nodeEnv = process.env.NODE_ENV): void {
    if (nodeEnv !== "development") return;
    if (/^mongodb\+srv:/i.test(uri) || !databaseHosts(uri).every(host => LOOPBACK.has(host)))
        throw new Error("Refusing to connect: next dev only uses a local MongoDB (127.0.0.1, localhost or ::1). " +
            "Set MONGO_DB_URI in .env.development.local (see README, Local database).");
}

/**
 * Connects once and returns the shared Mongoose instance.
 * The Express server exited the process when this failed; a Next.js server keeps running,
 * so a failed attempt is thrown to the caller and the next request retries.
 */
export async function connectDB(): Promise<typeof mongoose> {
    if (mongoose.connection.readyState === 1) return mongoose;
    const uri = databaseUri();
    assertDevelopmentDatabase(uri);
    cache.promise ??= mongoose.connect(uri).catch((error: unknown) => {
        cache.promise = null;
        console.log(`database cannot be connected ${error}`);
        throw error;
    });
    return cache.promise;
}
