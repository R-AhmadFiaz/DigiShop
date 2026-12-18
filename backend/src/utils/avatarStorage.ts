import {copyFile, mkdir, readFile, stat, unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {uploadOnCloudinary} from './cloudinary.js';
import {isStandaloneMode} from './standaloneMode.js';
import {apiError} from './apiError.js';

const maxSize=5*1024*1024;
export function imageDirectory():string {
    const base=process.env.DIGISHOP_DATA_DIR || (process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA,'DigiShop','Data')
        : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(),'.local','share'),'DigiShop'));
    return path.resolve(base,'images');
}
async function imageExtension(file:string):Promise<string> {
    const info=await stat(file);
    if(!info.isFile()||info.size<12||info.size>maxSize)throw new apiError(400,'Image must be a valid file smaller than 5 MB.');
    const data=await readFile(file);
    if(data[0]===0xff&&data[1]===0xd8&&data[2]===0xff)return '.jpg';
    if(data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return '.png';
    if(data.toString('ascii',0,6)==='GIF87a'||data.toString('ascii',0,6)==='GIF89a')return '.gif';
    if(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP')return '.webp';
    throw new apiError(400,'The uploaded file is not a supported JPEG, PNG, WebP or GIF image.');
}
export async function saveAvatar(filePath:string):Promise<string|null> {
    if(!filePath)return null;
    const ext=await imageExtension(filePath);
    if(!isStandaloneMode()){
        const uploaded=await uploadOnCloudinary(filePath);
        return uploaded?.url || null;
    }
    const directory=imageDirectory();await mkdir(directory,{recursive:true});
    const name=`${randomUUID()}${ext}`;const destination=path.join(directory,name);
    await copyFile(filePath,destination,constants.COPYFILE_EXCL);
    return `/api/v2/images/${name}`;
}
export async function removeLocalAvatar(reference:string|undefined|null):Promise<void> {
    const name=reference?.match(/^\/api\/v2\/images\/([0-9a-f-]{36}\.(?:jpg|png|gif|webp))$/i)?.[1];
    if(!name)return;
    const destination=path.resolve(imageDirectory(),name);
    if(path.dirname(destination)!==imageDirectory())return;
    await unlink(destination).catch(error=>{if(error.code!=='ENOENT')throw error;});
}
export {imageExtension};
