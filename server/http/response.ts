// Collects what a handler writes and turns it into a Web Response, matching what Express sent:
// JSON with charset, cookies with Path=/, weak ETags and 304 for fresh GET/HEAD requests.
import { createHash } from "node:crypto";
import type { ApiResponse, CookieOptions } from "./types.ts";

function serializeCookie(name: string, value: string, options: CookieOptions): string {
    let cookie = `${name}=${encodeURIComponent(value)}`;
    if (options.maxAge !== undefined) cookie += `; Max-Age=${Math.floor(options.maxAge / 1000)}`;
    if (options.domain) cookie += `; Domain=${options.domain}`;
    cookie += `; Path=${options.path ?? "/"}`;
    if (options.expires) cookie += `; Expires=${options.expires.toUTCString()}`;
    if (options.httpOnly) cookie += "; HttpOnly";
    if (options.sameSite) {
        const sameSite = options.sameSite === true ? "Strict" : options.sameSite[0]!.toUpperCase() + options.sameSite.slice(1);
        cookie += `; SameSite=${sameSite}`;
    }
    if (options.secure) cookie += "; Secure";
    return cookie;
}

/** The etag package's weak tag: W/"<length hex>-<sha1 base64, 27 chars>". */
function weakEtag(body: Buffer): string {
    if (body.length === 0) return 'W/"0-2jmj7l5rSw0yVvvlWAXkh9QXGOE"';
    return `W/"${body.length.toString(16)}-${createHash("sha1").update(body).digest("base64").substring(0, 27)}"`;
}

/** The fresh package: is the client's cached copy still valid? */
function isFresh(request: Request, etag: string | undefined): boolean {
    const noneMatch = request.headers.get("if-none-match");
    const modifiedSince = request.headers.get("if-modified-since");
    if (!noneMatch && !modifiedSince) return false;
    const cacheControl = request.headers.get("cache-control");
    if (cacheControl && /(?:^|,)\s*?no-cache\s*?(?:,|$)/.test(cacheControl)) return false;
    if (noneMatch && noneMatch !== "*") {
        if (!etag) return false;
        const strip = (tag: string) => tag.trim().replace(/^W\//, "");
        if (!noneMatch.split(",").some(tag => strip(tag) === strip(etag))) return false;
    }
    // Responses carry no Last-Modified, so If-Modified-Since alone never makes them fresh.
    if (modifiedSince && !noneMatch) return false;
    return true;
}

export class ResponseBuilder implements ApiResponse {
    statusCode = 200;
    private headers = new Map<string, { name: string; values: string[] }>();
    private cookies: string[] = [];
    private body: Buffer | null = null;
    private ended = false;
    private onEnd: () => void = () => {};

    get headersSent() { return this.ended; }
    get writableEnded() { return this.ended; }
    whenEnded(callback: () => void) { this.onEnd = callback; }

    status(code: number) { this.statusCode = code; return this; }

    setHeader(name: string, value: string | number | readonly string[]) {
        const values = Array.isArray(value) ? value.map(String) : [String(value)];
        this.headers.set(name.toLowerCase(), { name, values });
        return this;
    }
    getHeader(name: string) { return this.headers.get(name.toLowerCase())?.values.join(", "); }
    append(name: string, value: string) {
        const current = this.headers.get(name.toLowerCase());
        if (current) current.values.push(value); else this.setHeader(name, value);
        return this;
    }

    cookie(name: string, value: string, options: CookieOptions = {}) {
        const settings = { ...options };
        // Express turns maxAge into both Expires and Max-Age.
        if (settings.maxAge !== undefined) settings.expires = new Date(Date.now() + settings.maxAge);
        this.cookies.push(serializeCookie(name, String(value), settings));
        return this;
    }
    clearCookie(name: string, options: CookieOptions = {}) {
        // Express 5: an expired, empty cookie; maxAge and expires options are ignored.
        const { maxAge: _maxAge, expires: _expires, ...rest } = options;
        this.cookies.push(serializeCookie(name, "", { path: "/", ...rest, expires: new Date(1) }));
        return this;
    }

    json(value: unknown) {
        const text = JSON.stringify(value);
        if (!this.headers.has("content-type")) this.setHeader("Content-Type", "application/json; charset=utf-8");
        return this.end(text === undefined ? "" : text);
    }

    send(value?: unknown) {
        if (value !== null && typeof value === "object" && !Buffer.isBuffer(value)) return this.json(value);
        if (typeof value === "string" && !this.headers.has("content-type")) this.setHeader("Content-Type", "text/html; charset=utf-8");
        return this.end(value === undefined || value === null ? "" : Buffer.isBuffer(value) ? value : String(value));
    }

    private end(body: string | Buffer) {
        if (this.ended) return this;
        this.body = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
        this.ended = true;
        this.onEnd();
        return this;
    }

    toResponse(request: Request): Response {
        const headers = new Headers();
        for (const { name, values } of this.headers.values()) for (const value of values) headers.append(name, value);
        for (const cookie of this.cookies) headers.append("Set-Cookie", cookie);
        let status = this.statusCode;
        let body: Buffer | null = this.body;
        const method = request.method.toUpperCase();
        if (body !== null && !headers.has("etag") && status !== 204 && status !== 304) {
            const etag = weakEtag(body);
            headers.set("ETag", etag);
            const cacheable = (method === "GET" || method === "HEAD") && ((status >= 200 && status < 300) || status === 304);
            if (cacheable && isFresh(request, etag)) status = 304;
        }
        if (status === 204 || status === 304) {
            headers.delete("content-type");
            headers.delete("content-length");
            headers.delete("transfer-encoding");
            body = null;
        }
        if (method === "HEAD") body = null;
        return new Response(body === null ? null : new Uint8Array(body), { status, headers });
    }
}
