import type {Request,Response} from 'express';
import {asyncHandler} from '../utils/asyncHandler.js';
import {apiError} from '../utils/apiError.js';
import {imageDirectory} from '../utils/avatarStorage.js';
import {User} from '../models/user.model.js';
export const getLocalImage=asyncHandler(async(req:Request,res:Response)=>{
 const name=Array.isArray(req.params.filename)?'':req.params.filename||'';
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|gif|webp)$/i.test(name))throw new apiError(404,'Image not found');
 const reference=`/api/v2/images/${name}`;
 if(!req.user?.shopId||!await User.exists({shopId:req.user.shopId,avatar:reference}))throw new apiError(404,'Image not found');
 res.setHeader('Cache-Control','private, max-age=3600');
 res.sendFile(name,{root:imageDirectory(),dotfiles:'deny'},error=>{if(error&&!res.headersSent)res.status((error as NodeJS.ErrnoException).code==='ENOENT'?404:500).end();});
});
