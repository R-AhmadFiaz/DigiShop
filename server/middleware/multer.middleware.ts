import { single } from "../http/upload.ts";
import { apiError } from "../utils/apiError.ts";

// Same configuration as the Express backend's multer setup: images only, up to 5 MB,
// stored temporarily in ./public/temp as "<timestamp>-<original name>".
const options = {
  destination: "./public/temp",
  filename: (file: { originalname: string }) => `${Date.now()}-${file.originalname}`,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (file: { mimetype: string }) =>
    file.mimetype.startsWith("image/") ? null : new apiError(400, "Only Images types are allowed"),
};

export const upload = {
  single: (field: string) => single(field, options),
};
