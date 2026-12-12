// Single-file multipart uploads with multer 2's diskStorage behavior: only multipart requests are
// read, the file is written to a temporary folder, text fields become req.body, and limit errors
// carry multer's codes and messages.
import { mkdir, writeFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ApiRequest, ApiResponse, NextFunction, UploadedFile } from "./types.ts";

const messages = {
    LIMIT_PART_COUNT: "Too many parts",
    LIMIT_FILE_SIZE: "File too large",
    LIMIT_FILE_COUNT: "Too many files",
    LIMIT_FIELD_KEY: "Field name too long",
    LIMIT_FIELD_VALUE: "Field value too long",
    LIMIT_FIELD_COUNT: "Too many fields",
    LIMIT_UNEXPECTED_FILE: "Unexpected field",
    MISSING_FIELD_NAME: "Field name missing",
} as const;
export type UploadErrorCode = keyof typeof messages;

// Temporary upload folder. Express used ./public/temp, which it never served; in the Next.js app
// ./public is served to the web, so uploads wait outside it until they are sent on and deleted.
export const UPLOAD_TEMP_DIR = path.join(os.tmpdir(), "digishop-uploads");

/** multer's MulterError: no statusCode, so the error handler answers 500 as before. */
export class UploadError extends Error {
    code: UploadErrorCode;
    field: string | undefined;
    constructor(code: UploadErrorCode, field?: string) {
        super(messages[code]);
        this.name = "MulterError";
        this.code = code;
        this.field = field;
    }
}

export type UploadOptions = {
    destination: string;
    filename: (file: { originalname: string; mimetype: string }) => string;
    limits: { fileSize: number; files?: number; fields?: number; fieldSize?: number };
    fileFilter?: (file: { originalname: string; mimetype: string }) => Error | null;
};

function isMultipart(req: ApiRequest) {
    return /^multipart\/form-data\b/i.test(req.headers.get("content-type") ?? "");
}

// multer's append-field: a repeated plain field becomes an array.
function appendField(body: Record<string, unknown>, name: string, value: string) {
    const current = body[name];
    if (current === undefined) body[name] = value;
    else if (Array.isArray(current)) current.push(value);
    else body[name] = [current, value];
}

/** Reads one file from `field` and returns the middleware step that sets req.file and req.body. */
export function single(field: string, options: UploadOptions) {
    return async (req: ApiRequest, _res: ApiResponse, next: NextFunction) => {
        if (!isMultipart(req)) return next();
        const { limits } = options;
        // Refuse bodies that cannot fit the file limit before buffering them.
        const declared = Number(req.headers.get("content-length"));
        if (declared > limits.fileSize + 64 * 1024 + (limits.fieldSize ?? 1024 * 1024) * (limits.fields ?? 16))
            return next(new UploadError("LIMIT_FILE_SIZE", field));
        let form: FormData;
        try {
            form = await req.raw.formData();
        } catch {
            return next(new Error("Unexpected end of form"));
        }
        const body: Record<string, unknown> = Object.create(null);
        let fields = 0, files = 0;
        let received: File | null = null;
        for (const [name, value] of form.entries()) {
            if (typeof value === "string") {
                if (limits.fields !== undefined && ++fields > limits.fields) return next(new UploadError("LIMIT_FIELD_COUNT"));
                if (limits.fieldSize !== undefined && Buffer.byteLength(value) > limits.fieldSize) return next(new UploadError("LIMIT_FIELD_VALUE", name));
                appendField(body, name, value);
                continue;
            }
            // multer skips file parts without a filename (an empty file input).
            if (!value.name) continue;
            if (limits.files !== undefined && ++files > limits.files) return next(new UploadError("LIMIT_FILE_COUNT"));
            if (name !== field || received) return next(new UploadError("LIMIT_UNEXPECTED_FILE", name));
            received = value;
        }
        req.body = body;
        if (!received) return next();
        const info = { originalname: received.name, mimetype: received.type || "application/octet-stream" };
        if (options.fileFilter) {
            const rejected = options.fileFilter(info);
            if (rejected) return next(rejected);
        }
        if (received.size > limits.fileSize) return next(new UploadError("LIMIT_FILE_SIZE", field));
        await mkdir(options.destination, { recursive: true });
        const filename = options.filename(info);
        const filePath = path.join(options.destination, filename);
        try {
            await writeFile(filePath, Buffer.from(await received.arrayBuffer()));
        } catch (error) {
            await unlink(filePath).catch(() => {});
            return next(error);
        }
        const file: UploadedFile = {
            fieldname: field, originalname: info.originalname, encoding: "7bit", mimetype: info.mimetype,
            destination: options.destination, filename, path: filePath, size: received.size,
        };
        req.file = file;
        next();
    };
}
