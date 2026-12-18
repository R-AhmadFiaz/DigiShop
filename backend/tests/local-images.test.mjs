import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';

const data=await fs.mkdtemp(path.join(os.tmpdir(),'digishop-image-data-'));
process.env.DIGISHOP_DATA_DIR=data;process.env.DIGISHOP_MODE='standalone';process.env.NODE_ENV='test';
process.env.ACCESS_TOKEN_SECRET='local-image-test-secret';process.env.ACCESS_TOKEN_EXPIRY='15m';
delete process.env.CLOUDINARY_CLOUD_NAME;delete process.env.CLOUDINARY_API_KEY;delete process.env.CLOUDINARY_API_SECRET;
const {saveAvatar,imageDirectory}=await import('../dist/utils/avatarStorage.js');
const {app}=await import('../dist/app.js');const {User}=await import('../dist/models/user.model.js');
const actor={_id:'000000000000000000000001',shopId:'000000000000000000000010',role:'OWNER'};
User.findById=()=>({select:async()=>actor});let allowed=true;
User.exists=async filter=>allowed&&String(filter.shopId)===actor.shopId&&filter.avatar===reference;
const fixtures={jpg:Buffer.from([0xff,0xd8,0xff,...Array(9).fill(0)]),png:Buffer.from([137,80,78,71,13,10,26,10,...Array(4).fill(0)]),gif:Buffer.from('GIF89a000000'),webp:Buffer.from('RIFF0000WEBP')};
let reference;
await test('standalone images validate formats, size, signatures, auth, shop scope, traversal and persistence without Cloudinary',async()=>{
 const files=[];
 try{
  for(const [format,bytes] of Object.entries(fixtures)){
   const input=path.join(data,`input-${format}`);await fs.writeFile(input,bytes);files.push(input);
   const stored=await saveAvatar(input);if(format==='png')reference=stored;
   assert.match(stored,/^\/api\/v2\/images\/[0-9a-f-]{36}\.\w+$/);
   assert.equal(path.dirname(imageDirectory()),data);
  }
  const bad=path.join(data,'bad');await fs.writeFile(bad,'not an image');await assert.rejects(saveAvatar(bad),e=>e.statusCode===400);
  const tooLarge=path.join(data,'large');await fs.writeFile(tooLarge,Buffer.concat([fixtures.png,Buffer.alloc(5*1024*1024)]));await assert.rejects(saveAvatar(tooLarge),e=>e.statusCode===400);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url=`http://127.0.0.1:${server.address().port}${reference}`;
  try{
   assert.equal((await fetch(url)).status,400);
   const auth=`Bearer ${jwt.sign({_id:actor._id},process.env.ACCESS_TOKEN_SECRET)}`;
   let response=await fetch(url,{headers:{Authorization:auth}});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/image\/png/);
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),fixtures.png);
   allowed=false;assert.equal((await fetch(url,{headers:{Authorization:auth}})).status,404);allowed=true;
   assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/v2/images/..%2F..%2Fsecret.png`,{headers:{Authorization:auth}})).status,404);
  }finally{await new Promise(r=>server.close(r));}
  // A fresh HTTP server still reads the persisted file from the same data directory.
  const restarted=app.listen(0,'127.0.0.1');await new Promise(r=>restarted.once('listening',r));
  try{const response=await fetch(`http://127.0.0.1:${restarted.address().port}${reference}`,{headers:{Authorization:`Bearer ${jwt.sign({_id:actor._id},process.env.ACCESS_TOKEN_SECRET)}`}});assert.equal(response.status,200);}finally{await new Promise(r=>restarted.close(r));}
 }finally{await fs.rm(data,{recursive:true,force:true});}
});
