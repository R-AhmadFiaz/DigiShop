// Turns a list of Express-style steps (middleware then controller) into a Next.js Route Handler.
import { apiError } from "../utils/apiError.ts";
import { buildRequest, parseBody } from "./request.ts";
import { ResponseBuilder } from "./response.ts";
import type { ApiRequest, Step } from "./types.ts";

type Params = Record<string, string | string[] | undefined>;
export type RouteContext = { params: Promise<Params> };
export type RouteHandler = ((request: Request, context: RouteContext) => Promise<Response>) & { steps: readonly Step[]; options: RouteOptions };
export type RouteOptions = {
    /** Rename URL segments for a handler, e.g. { quotationId: "orderId" } gives req.params.quotationId. */
    params?: Record<string, string>;
    /** Fixed segment values, for a static path Express matched with a param route, e.g. { id: "low-stock" }. */
    fixed?: Record<string, string>;
};

class EndOfChain extends Error {}

/** Express's app-level error handler from app.ts, unchanged. */
function sendError(err: any, res: ResponseBuilder) {
    const status = err?.statusCode || 500;
    const hideInternalError = process.env.NODE_ENV === "production" &&
        (status >= 500 || !(err instanceof apiError));
    res.status(status).json({
        success: false,
        message: hideInternalError ? "Internal server error" : err?.message || "Something Went Wrong",
    });
}

/** Express's final handler for requests no route answers. */
function sendNotFound(req: ApiRequest, res: ResponseBuilder) {
    const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const message = `Cannot ${req.method} ${encodeURI(decodeURI(req.path))}`;
    res.status(404);
    res.setHeader("Content-Security-Policy", "default-src 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error</title>\n</head>\n<body>\n<pre>${escape(message)}</pre>\n</body>\n</html>\n`);
}

/** Runs the steps like Express: next() continues, next(error) or a throw/rejection skips to the error handler. */
function runSteps(steps: readonly Step[], req: ApiRequest, res: ResponseBuilder): Promise<void> {
    return new Promise((resolve, reject) => {
        res.whenEnded(resolve);
        let index = 0;
        const next = (error?: unknown) => {
            if (res.writableEnded) return;
            if (error !== undefined && error !== null) return reject(error);
            const step = steps[index++];
            if (!step) return reject(new EndOfChain());
            try {
                const result = step(req, res, next);
                if (result && typeof (result as Promise<unknown>).then === "function") (result as Promise<unknown>).then(undefined, next);
            } catch (thrown) {
                next(thrown);
            }
        };
        next();
    });
}

function toParams(raw: Params, rename: Record<string, string> = {}, fixed: Record<string, string> = {}): Record<string, string> {
    const params: Record<string, string> = {};
    for (const [name, value] of Object.entries(raw)) if (typeof value === "string") params[name] = value;
    for (const [alias, segment] of Object.entries(rename)) {
        const value = params[segment];
        if (value !== undefined) { params[alias] = value; delete params[segment]; }
    }
    return { ...params, ...fixed };
}

export function route(...args: [RouteOptions, ...Step[]] | Step[]): RouteHandler {
    const hasOptions = args.length > 0 && typeof args[0] !== "function";
    const options: RouteOptions = hasOptions ? (args[0] as RouteOptions) : {};
    const steps = (hasOptions ? args.slice(1) : args) as Step[];
    const handler = async (request: Request, context: RouteContext) => {
        const res = new ResponseBuilder();
        let req: ApiRequest | undefined;
        try {
            const params = toParams((await context?.params) ?? {}, options.params, options.fixed);
            // The body is read before routing, as express.json ran before every router.
            req = buildRequest(request, params, undefined);
            req.body = await parseBody(request);
            await runSteps(steps, req, res);
        } catch (error) {
            if (!res.writableEnded) {
                if (error instanceof EndOfChain && req) sendNotFound(req, res);
                else sendError(error, res);
            }
        }
        return res.toResponse(request);
    };
    return Object.assign(handler, { steps, options });
}

/** Methods a path does not support get Express's 404 page, as they did before. */
export const notFound = route();
