import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { type Request } from "express";
import { type FileFilterCallback } from "multer";

import { apiError } from "../utils/apiError.js";

const tempDirectory = path.resolve(process.env.DIGISHOP_TEMP_DIR || path.join(process.cwd(), "public", "temp"));
fs.mkdirSync(tempDirectory, {recursive: true});

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, tempDirectory),
  filename: (_req, _file, cb) => cb(null, `${randomUUID()}.upload`)
});

const fileFilter = (req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
  if (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
    cb(null, true)
  }
  else{
    cb(new apiError(400, 'Upload a JPEG, PNG, WebP or GIF image'))
  }
} 

// 2. Export configured multer middleware instance
export const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024
  },
  fileFilter
});
