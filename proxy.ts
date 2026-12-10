// Next.js 16 proxy (formerly middleware): CORS for the API, as the Express app applied it.
import { NextResponse, type NextRequest } from "next/server";
import { corsHeaders, preflightResponse } from "./server/http/cors.ts";

export function proxy(request: NextRequest) {
    if (request.method === "OPTIONS") return preflightResponse(request);
    const response = NextResponse.next();
    for (const [name, value] of corsHeaders()) response.headers.append(name, value);
    return response;
}

export const config = { matcher: "/api/:path*" };
