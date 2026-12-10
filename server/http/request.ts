// Builds the handler request from a Web Request, reproducing what the Express app did before
// any route ran: express.json({limit:'16kb'}), express.urlencoded({extended:true, limit:'16kb'}),
// cookieParser() and Express 5's "simple" query parser.
import querystring from "node:querystring";
import zlib from "node:zlib";
import { promisify } from "node:util";
import qs from "qs";
import type { ApiRequest, Query } from "./types.ts";

export const BODY_LIMIT = 16 * 1024;

/** An HTTP error shaped like body-parser's (statusCode + message, not an apiError). */
export class HttpError extends Error {
    statusCode: number;
    status: number;
    type: string;
    constructor(statusCode: number, message: string, type: string) {
        super(message);
        this.statusCode = statusCode;
        this.status = statusCode;
        this.type = type;
    }
}

const inflaters: Record<string, (buffer: Buffer) => Promise<Buffer>> = {
    gzip: promisify(zlib.gunzip), deflate: promisify(zlib.inflate), br: promisify(zlib.brotliDecompress),
};

function mediaType(headers: Headers) {
    const value = headers.get("content-type");
    if (!value) return { type: "", charset: undefined as string | undefined };
    const [type = "", ...params] = value.split(";");
    let charset: string | undefined;
    for (const param of params) {
        const [key, raw] = param.split("=");
        if (key?.trim().toLowerCase() === "charset" && raw) charset = raw.trim().replace(/^"|"$/g, "").toLowerCase();
    }
    return { type: type.trim().toLowerCase(), charset };
}

// type-is hasBody: a request has a body when it declares Transfer-Encoding or a Content-Length.
function hasBody(headers: Headers) {
    return headers.get("transfer-encoding") !== null || (headers.get("content-length") !== null && !Number.isNaN(Number(headers.get("content-length"))));
}

async function readText(request: Request, charset: string): Promise<string> {
    const declared = Number(request.headers.get("content-length"));
    const encoding = (request.headers.get("content-encoding") || "identity").toLowerCase();
    if (encoding === "identity" && declared > BODY_LIMIT) throw new HttpError(413, "request entity too large", "entity.too.large");
    let buffer: Buffer = Buffer.from(await request.arrayBuffer());
    if (encoding !== "identity") {
        const inflate = inflaters[encoding];
        if (!inflate) throw new HttpError(415, `unsupported content encoding "${encoding}"`, "encoding.unsupported");
        try { buffer = await inflate(buffer); }
        catch { throw new HttpError(400, "invalid content encoding", "encoding.invalid"); }
    }
    if (buffer.length > BODY_LIMIT) throw new HttpError(413, "request entity too large", "entity.too.large");
    return new TextDecoder(charset).decode(buffer);
}

function parseJson(body: string): unknown {
    if (body.length === 0) return {};
    const first = /^[\x20\x09\x0a\x0d]*([^\x20\x09\x0a\x0d])/.exec(body)?.[1];
    if (first !== "{" && first !== "[") {
        // body-parser's strict-mode message: the native JSON error at the first character.
        const index = first === undefined ? -1 : body.indexOf(first);
        const partial = index === -1 ? "" : body.substring(0, index) + "#".repeat(body.length - index);
        try { JSON.parse(partial); }
        catch (error) {
            const message = (error as Error).message.replace(/#+/g, placeholder => body.substring(index, index + placeholder.length));
            throw Object.assign(new SyntaxError(message), { statusCode: 400, status: 400, type: "entity.parse.failed", body });
        }
    }
    try { return JSON.parse(body); }
    catch (error) {
        throw Object.assign(new SyntaxError((error as Error).message), { statusCode: 400, status: 400, type: "entity.parse.failed", body });
    }
}

function parseUrlencoded(body: string): unknown {
    if (!body.length) return {};
    let count = 0, index = -1;
    do { if (++count > 1000) throw new HttpError(413, "too many parameters", "parameters.too.many"); index = body.indexOf("&", index + 1); } while (index !== -1);
    try {
        return qs.parse(body, { allowPrototypes: true, arrayLimit: Math.max(100, count), depth: 32, parameterLimit: 1000, strictDepth: true, charset: "utf-8" });
    } catch (error) {
        if (error instanceof RangeError) throw new HttpError(400, "The input exceeded the depth", "querystring.parse.rangeError");
        throw error;
    }
}

/** Parses the body the way express.json / express.urlencoded did; other bodies stay undefined. */
export async function parseBody(request: Request): Promise<unknown> {
    if (!hasBody(request.headers)) return undefined;
    const { type, charset } = mediaType(request.headers);
    if (type === "application/json") {
        const encoding = charset ?? "utf-8";
        if (!encoding.startsWith("utf-")) throw new HttpError(415, `unsupported charset "${encoding.toUpperCase()}"`, "charset.unsupported");
        return parseJson(await readText(request, encoding));
    }
    if (type === "application/x-www-form-urlencoded") {
        const encoding = charset ?? "utf-8";
        if (encoding !== "utf-8" && encoding !== "iso-8859-1") throw new HttpError(415, `unsupported charset "${encoding.toUpperCase()}"`, "charset.unsupported");
        return parseUrlencoded(await readText(request, encoding));
    }
    return undefined;
}

/** cookie-parser: decode values, and turn "j:" values into JSON. */
export function parseCookies(header: string | null): Record<string, string | unknown> {
    const cookies: Record<string, string | unknown> = {};
    if (!header) return cookies;
    for (const part of header.split(";")) {
        const at = part.indexOf("=");
        if (at < 0) continue;
        const name = part.slice(0, at).trim();
        if (!name || name in cookies) continue;
        let value = part.slice(at + 1).trim();
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
        try { value = value.includes("%") ? decodeURIComponent(value) : value; } catch { /* keep the raw value */ }
        cookies[name] = value;
    }
    for (const [name, value] of Object.entries(cookies)) {
        if (typeof value === "string" && value.startsWith("j:")) {
            try { cookies[name] = JSON.parse(value.slice(2)); } catch { /* not JSON: keep the string */ }
        }
    }
    return cookies;
}

/**
 * The client address. `next start` sets X-Forwarded-For to the socket address when the header is
 * missing; behind Render's proxy the last entry is the address the proxy saw.
 */
export function clientIp(headers: Headers): string {
    const forwarded = headers.get("x-forwarded-for");
    const last = forwarded?.split(",").map(part => part.trim()).filter(Boolean).at(-1);
    return last ?? "";
}

export function buildRequest(request: Request, params: Record<string, string>, body: unknown): ApiRequest {
    const url = new URL(request.url);
    const query = querystring.parse(url.search.slice(1)) as Query;
    const headers = request.headers;
    return {
        method: request.method.toUpperCase(),
        originalUrl: url.pathname + url.search,
        path: url.pathname,
        params,
        query,
        body,
        cookies: parseCookies(headers.get("cookie")),
        headers,
        ip: clientIp(headers),
        user: undefined as unknown as ApiRequest["user"],
        header: (name: string) => {
            const lower = name.toLowerCase();
            // Express treats Referer and Referrer as the same header.
            const value = lower === "referer" || lower === "referrer" ? headers.get("referer") ?? headers.get("referrer") : headers.get(lower);
            return value ?? undefined;
        },
        raw: request,
    };
}
