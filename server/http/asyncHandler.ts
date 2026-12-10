import type { ApiRequest, ApiResponse, NextFunction } from "./types.ts";

type asyncReqHandler = (req: ApiRequest, res: ApiResponse, next: NextFunction) => Promise<any>;

// Same contract as the Express backend's asyncHandler: a rejected handler is passed to next(error).
export const asyncHandler = (reqHandler: asyncReqHandler) => {
    return async (req: ApiRequest, res: ApiResponse, next: NextFunction): Promise<void> => {
        try {
            await reqHandler(req, res, next);
        } catch (error) {
            next(error);
        }
    };
};
