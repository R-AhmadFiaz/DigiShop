import {Router} from 'express';
import {verifyJWT} from '../middleware/auth.middleware.js';
import {getLocalImage} from '../controllers/image.controller.js';
export const imageRouter=Router();
imageRouter.get('/:filename',verifyJWT,getLocalImage);
