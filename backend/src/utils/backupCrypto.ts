import {createCipheriv,createDecipheriv,randomBytes,scrypt as scryptCallback} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {open,rm} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
const magic=Buffer.from('DIGISHOPBK1','ascii');
const saltSize=16;
const ivSize=12;
const tagSize=16;
const headerSize=magic.length+saltSize+ivSize;
const keyLength=32;

async function deriveKey(passphrase:string,salt:Buffer):Promise<Buffer>{
    if(typeof passphrase!=='string'||passphrase.length<12)throw new Error('Recovery passphrase must contain at least 12 characters.');
    return new Promise<Buffer>((resolve,reject)=>scryptCallback(passphrase,salt,keyLength,{N:32768,r:8,p:1,maxmem:64*1024*1024},(error,key)=>error?reject(error):resolve(key)));
}

export async function encryptBackupFile(source:string,destination:string,passphrase:string):Promise<void>{
    const salt=randomBytes(saltSize),iv=randomBytes(ivSize),key=await deriveKey(passphrase,salt);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    const header=Buffer.concat([magic,salt,iv]);
    try{
        const handle=await open(destination,'wx',0o600);
        try{await handle.writeFile(header);}finally{await handle.close();}
        await pipeline(createReadStream(source),cipher,createWriteStream(destination,{flags:'a'}));
        const tag=cipher.getAuthTag();
        const output=await open(destination,'a');
        try{await output.writeFile(tag);}finally{await output.close();}
    }catch(error){await rm(destination,{force:true});throw error;}
    finally{key.fill(0);}
}

export async function decryptBackupFile(source:string,destination:string,passphrase:string):Promise<void>{
    const file=await open(source,'r');
    let key:Buffer|undefined;
    try{
        const info=await file.stat();
        if(info.size<=headerSize+tagSize)throw new Error('Backup archive is incomplete.');
        const header=Buffer.alloc(headerSize),tag=Buffer.alloc(tagSize);
        await file.read(header,0,headerSize,0);
        if(!header.subarray(0,magic.length).equals(magic))throw new Error('Unsupported DigiShop backup format.');
        await file.read(tag,0,tagSize,info.size-tagSize);
        const salt=header.subarray(magic.length,magic.length+saltSize);
        const iv=header.subarray(magic.length+saltSize,headerSize);
        key=await deriveKey(passphrase,salt);
        const decipher=createDecipheriv('aes-256-gcm',key,iv);
        decipher.setAuthTag(tag);
        await pipeline(createReadStream(source,{start:headerSize,end:info.size-tagSize-1}),decipher,createWriteStream(destination,{flags:'wx',mode:0o600}));
    }catch(error){await rm(destination,{force:true});throw error;}
    finally{key?.fill(0);await file.close();}
}
