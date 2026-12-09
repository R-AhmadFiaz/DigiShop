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

/**
 * Connects once and returns the shared Mongoose instance.
 * The Express server exited the process when this failed; a Next.js server keeps running,
 * so a failed attempt is thrown to the caller and the next request retries.
 */
export async function connectDB(): Promise<typeof mongoose> {
    if (mongoose.connection.readyState === 1) return mongoose;
    cache.promise ??= mongoose.connect(databaseUri()).catch((error: unknown) => {
        cache.promise = null;
        console.log(`database cannot be connected ${error}`);
        throw error;
    });
    return cache.promise;
}
