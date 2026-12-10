import { type Request, type Response, type NextFunction } from "../http/types.ts" 
import { apiError } from "../utils/apiError.ts"
import { nextTick } from "node:process"

export const verifyAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.role !== 'ADMIN') {
        throw new apiError(403, 'Admin Access Required')
    }
    
    next()
}