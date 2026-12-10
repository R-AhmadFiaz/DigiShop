// The Express app's cors({ origin: process.env.CORS_ORIGIN || '*', credentials: true }).

function allowedOrigin() {
    return process.env.CORS_ORIGIN || "*";
}

/** Headers cors added to every non-preflight response. */
export function corsHeaders(): Array<[string, string]> {
    const origin = allowedOrigin();
    const headers: Array<[string, string]> = [["Access-Control-Allow-Origin", origin], ["Access-Control-Allow-Credentials", "true"]];
    if (origin !== "*") headers.push(["Vary", "Origin"]);
    return headers;
}

/** cors answered every OPTIONS request itself with 204. */
export function preflightResponse(request: Request): Response {
    const headers = new Headers(corsHeaders());
    headers.set("Access-Control-Allow-Methods", "GET,HEAD,PUT,PATCH,POST,DELETE");
    const requested = request.headers.get("access-control-request-headers");
    if (requested) {
        headers.set("Access-Control-Allow-Headers", requested);
        headers.append("Vary", "Access-Control-Request-Headers");
    }
    headers.set("Content-Length", "0");
    return new Response(null, { status: 204, headers });
}
