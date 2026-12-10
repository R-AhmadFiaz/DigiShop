// The request/response surface the DigiShop handlers use. It replaces the parts of
// Express's req/res that the controllers and middleware relied on, with the same names
// and behavior, so the business logic is unchanged.
import type { IUser } from "../models/user.model.ts";

export type Query = Record<string, string | string[] | undefined>;

/** A file received from a multipart upload, stored in a temporary file (multer's shape). */
export interface UploadedFile {
    fieldname: string;
    originalname: string;
    encoding: string;
    mimetype: string;
    destination: string;
    filename: string;
    path: string;
    size: number;
}

export interface ApiRequest {
    method: string;
    /** Path and query string exactly as requested, e.g. /api/v2/orders?page=2 */
    originalUrl: string;
    path: string;
    params: Record<string, string>;
    query: Query;
    /** Parsed JSON or form body; undefined when the request has no parsed body (as in Express). */
    body: any;
    cookies: Record<string, any>;
    headers: Headers;
    /** Client address used for rate limiting. */
    ip: string;
    /** Set by verifyJWT. */
    user: IUser;
    /** Set by the upload steps. */
    file?: UploadedFile;
    /** Set by rate limiters, as express-rate-limit did. */
    rateLimit?: { limit: number; used: number; remaining: number; resetTime: Date; key: string };
    header(name: string): string | undefined;
    /** The original Web request, for multipart parsing. */
    raw: Request;
}

export interface CookieOptions {
    httpOnly?: boolean;
    secure?: boolean;
    path?: string;
    maxAge?: number;
    expires?: Date;
    sameSite?: "strict" | "lax" | "none" | boolean;
    domain?: string;
}

export interface ApiResponse {
    statusCode: number;
    readonly headersSent: boolean;
    readonly writableEnded: boolean;
    status(code: number): this;
    json(body: unknown): this;
    send(body?: unknown): this;
    setHeader(name: string, value: string | number | readonly string[]): this;
    getHeader(name: string): string | undefined;
    append(name: string, value: string): this;
    cookie(name: string, value: string, options?: CookieOptions): this;
    clearCookie(name: string, options?: CookieOptions): this;
}

export type NextFunction = (error?: unknown) => void;
export type Step = (req: ApiRequest, res: ApiResponse, next: NextFunction) => unknown;

// The names the handlers used with Express.
export type { ApiRequest as Request, ApiResponse as Response };
