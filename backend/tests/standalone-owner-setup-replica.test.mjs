import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import jwt from 'jsonwebtoken';
import {existsSync} from 'node:fs';
import {mongodBinary} from './mongod-binary.mjs';

process.env.DOTENV_CONFIG_PATH=path.join(os.tmpdir(),'digishop-standalone-no-env');
process.env.NODE_ENV='test';process.env.ACCESS_TOKEN_SECRET='standalone-test-access';process.env.REFRESH_TOKEN_SECRET='standalone-test-refresh';
process.env.ACCESS_TOKEN_EXPIRY='15m';process.env.REFRESH_TOKEN_EXPIRY='7d';process.env.DIGISHOP_MODE='standalone';
delete process.env.OPENAI_API_KEY;
const {app}=await import('../dist/app.js');
const {User}=await import('../dist/models/user.model.js');
const {Shop}=await import('../dist/models/shop.model.js');
const {StandaloneSetup}=await import('../dist/models/standaloneSetup.model.js');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

await test('standalone first owner is atomic, subscription-free, and one-time on a disposable replica set',{skip:!existsSync(mongodBinary)},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'digishop-standalone-owner-'));
 const finder=net.createServer();await new Promise(resolve=>finder.listen(0,'127.0.0.1',resolve));const port=finder.address().port;await new Promise(resolve=>finder.close(resolve));
 const mongo=spawn(mongodBinary,['--dbpath',dir,'--bind_ip','127.0.0.1','--port',String(port),'--replSet','standaloneTest','--logpath',path.join(dir,'mongod.log')],{windowsHide:true,stdio:'ignore'});
 let server;
 try {
  for(let n=0;;n++){try{await mongoose.connect(`mongodb://127.0.0.1:${port}/standalone_test?directConnection=true`,{serverSelectionTimeoutMS:500});break}catch(e){if(n>60)throw e;await sleep(100)}}
  await mongoose.connection.db.admin().command({replSetInitiate:{_id:'standaloneTest',members:[{_id:0,host:`127.0.0.1:${port}`}]}});
  for(let n=0;!(await mongoose.connection.db.admin().command({hello:1})).isWritablePrimary;n++){if(n>200)throw Error('No primary');await sleep(100)}
  for(const model of Object.values(mongoose.models)){try{await model.createCollection()}catch(e){if(e.code!==48)throw e}}
  server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}/api/v2`;
  const registration=await fetch(base+'/users/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'first-owner',email:'first-owner@local.test',password:'Local-Only-setup-password-123!',shopName:'Standalone Shop',contactNo:'03123456789',address:'Local address'})});
  assert.equal(registration.status,201,await registration.text());
  const owner=await User.findOne({username:'first-owner'});assert.ok(owner);assert.equal(owner.role,'OWNER');
  const shop=await Shop.findById(owner.shopId);assert.ok(shop);assert.equal(shop.subscriptionActive,true);assert.equal(shop.subscriptionExpiry,null);
  assert.equal(await StandaloneSetup.countDocuments({_id:'primary-owner'}),1);
  // Simulate an older local database created before the primary-owner marker existed.
  const ownerSnapshot=owner.toObject();const shopSnapshot=shop.toObject();
  await StandaloneSetup.deleteOne({_id:'primary-owner'});
  const legacyAttempt=await fetch(base+'/users/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'legacy-claim',email:'legacy-claim@local.test',password:'Another-Local-password-123!',shopName:'Unauthorized Legacy Claim',contactNo:'03999999998',address:'Test'})});
  assert.equal(legacyAttempt.status,409,await legacyAttempt.text());
  assert.equal(await User.countDocuments({role:'OWNER'}),1);
  assert.deepEqual((await User.findById(owner._id)).toObject(),ownerSnapshot);
  assert.deepEqual((await Shop.findById(shop._id)).toObject(),shopSnapshot);
  assert.equal(await StandaloneSetup.countDocuments({_id:'primary-owner'}),0);
  const token=jwt.sign({_id:owner._id},process.env.ACCESS_TOKEN_SECRET);
  let customerResponse=await fetch(base+'/customers/create-customer',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({name:'Synthetic customer',phoneNo:'03000000001',address:'Test'})});
  assert.equal(customerResponse.status,201,await customerResponse.text());
  process.env.DIGISHOP_MODE='hosted';
  customerResponse=await fetch(base+'/customers/create-customer',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({name:'Hosted blocked customer',phoneNo:'03000000002',address:'Test'})});
  assert.equal(customerResponse.status,403);
  process.env.DIGISHOP_MODE='standalone';
  await Shop.updateOne({_id:shop._id},{$set:{subscriptionActive:false,subscriptionExpiry:new Date(0)}});
  customerResponse=await fetch(base+'/customers/create-customer',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({name:'Expired standalone customer',phoneNo:'03000000003',address:'Test'})});
  assert.equal(customerResponse.status,201,await customerResponse.text());
  const duplicate=await fetch(base+'/users/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'second-owner',email:'second-owner@local.test',password:'Another-Local-password-123!',shopName:'Unauthorized Second Shop',contactNo:'03999999999',address:'Test'})});
  assert.equal(duplicate.status,409);assert.equal(await User.countDocuments({role:'OWNER'}),1);
  assert.equal((await fetch(base+'/customers/create-customer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'No auth',phoneNo:'03000000004'})})).status,400);
 } finally {
  process.env.DIGISHOP_MODE='standalone';if(server)await new Promise(resolve=>server.close(resolve));await mongoose.disconnect();mongo.kill();await new Promise(resolve=>mongo.exitCode!==null?resolve():mongo.once('exit',resolve));await fs.rm(dir,{recursive:true,force:true});
 }
});
