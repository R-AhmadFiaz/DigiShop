import {Router} from 'express';
import multer from 'multer';
import os from 'node:os';
import path from 'node:path';
import {mkdir,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {verifyJWT} from '../middleware/auth.middleware.js';
import {verifyOwner,verifyShopUser} from '../middleware/role.middleware.js';
import {asyncHandler} from '../utils/asyncHandler.js';
import {apiError} from '../utils/apiError.js';
import {createBackup,getBackupFile,getBackupStatus,restoreBackup,saveBackupSettings,saveRecoveryPassphrase} from '../utils/backupService.js';

export const backupRouter=Router();
backupRouter.use(verifyJWT,verifyShopUser,verifyOwner);
const localAppData=process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local');
const uploadRoot=path.join(localAppData,'DigiShop','BackupWork','restore-uploads');
const upload=multer({storage:multer.diskStorage({destination:(_req,_file,cb)=>{void mkdir(uploadRoot,{recursive:true}).then(()=>cb(null,uploadRoot)).catch(error=>cb(error as Error,uploadRoot));},filename:(_req,_file,cb)=>cb(null,randomUUID()+'.dgbak')}),limits:{fileSize:10*1024*1024*1024,files:1},fileFilter:(_req,file,cb)=>cb(null,path.extname(file.originalname).toLowerCase()==='.dgbak')});

backupRouter.get('/',asyncHandler(async(_req,res)=>res.json({success:true,data:await getBackupStatus()})));
backupRouter.put('/settings',asyncHandler(async(req,res)=>res.json({success:true,data:await saveBackupSettings(req.body)})));
backupRouter.put('/recovery-passphrase',asyncHandler(async(req,res)=>{
 if(typeof req.body?.passphrase!=='string')throw new apiError(400,'Enter a recovery passphrase.');
 const result=await saveRecoveryPassphrase(req.body.passphrase);res.json({success:true,data:result,message:'Recovery passphrase protected for this Windows account. Keep a separate copy for recovery on another computer.'});
}));
backupRouter.post('/',asyncHandler(async(_req,res)=>res.status(201).json({success:true,data:await createBackup()})));
backupRouter.get('/:name',asyncHandler(async(req,res)=>{
 const value=req.params.name;const file=await getBackupFile(Array.isArray(value)?value[0]||'':value||'');res.download(file,path.basename(file),error=>{if(error&&!res.headersSent)res.status(404).end();});
}));
backupRouter.post('/restore',upload.single('backup'),asyncHandler(async(req,res)=>{
 const file=req.file;
 if(!file){throw new apiError(400,'Choose a valid .dgbak backup file.');}
 try{
  if(typeof req.body?.passphrase!=='string'||typeof req.body?.confirmation!=='string')throw new apiError(400,'Enter the recovery passphrase and confirmation phrase.');
  if(req.body.confirmation!=='RESTORE DigiShop DATA')throw new apiError(400,'Type RESTORE DigiShop DATA to confirm replacing the active database.');
  const result=await restoreBackup(file.path,req.body.passphrase,req.body.confirmation);
  res.json({success:true,message:'DigiShop backup restored. Restart the application before continuing.',data:result});
 }finally{await rm(file.path,{force:true}).catch(()=>undefined);}
}));
