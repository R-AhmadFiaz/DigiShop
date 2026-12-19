import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

process.env.NODE_ENV='test';
process.env.DIGISHOP_MODE='standalone';
process.env.ACCESS_TOKEN_SECRET='synthetic-standalone-access';
process.env.REFRESH_TOKEN_SECRET='synthetic-standalone-refresh';
process.env.ACCESS_TOKEN_EXPIRY='15m';
process.env.REFRESH_TOKEN_EXPIRY='7d';
process.env.DOTENV_CONFIG_PATH='C:/digishop-no-env-for-standalone-admin-test';

const {app}=await import('../dist/app.js');
const {User}=await import('../dist/models/user.model.js');
const {Shop}=await import('../dist/models/shop.model.js');
const adminId=new mongoose.Types.ObjectId(),ownerId=new mongoose.Types.ObjectId(),shopId=new mongoose.Types.ObjectId();
let tokenGenerationCount=0;
function makeUser(_id,role,username){
 const user={_id,role,username,email:username+'@example.test',password:'synthetic-hash',shopId:role==='OWNER'?shopId:undefined,refreshToken:null,
  async isPasswordCorrect(password){return password==='synthetic-password';},
  generateAccessToken(){tokenGenerationCount++;return jwt.sign({_id:this._id,role:this.role},process.env.ACCESS_TOKEN_SECRET,{expiresIn:'15m'});},
  generateRefreshToken(){tokenGenerationCount++;return jwt.sign({_id:this._id,role:this.role},process.env.REFRESH_TOKEN_SECRET,{expiresIn:'7d'});},
  async save(){return this;},
 };
 return user;
}
const admin=makeUser(adminId,'ADMIN','synthetic-platform-admin'),owner=makeUser(ownerId,'OWNER','synthetic-shop-owner');
const users=new Map([[String(adminId),admin],[String(ownerId),owner]]);
User.findOne=async filter=>{
 const username=filter.$or.find(value=>value.username)?.username,email=filter.$or.find(value=>value.email)?.email;
 return [admin,owner].find(user=>(username&&user.username===username)||(email&&user.email===email))||null;
};
User.findById=id=>({select:async()=>users.get(String(id))||null});
Shop.findById=async()=>({_id:shopId,name:'Synthetic shop',address:'Test only',contactNo:'00000000000',isActive:true});
const server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const base='http://127.0.0.1:'+server.address().port+'/api/v2';
async function request(route,{method='POST',body,token}={}){
 const response=await fetch(base+route,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
 return {status:response.status,body:await response.json().catch(()=>null),cookies:response.headers.getSetCookie()};
}
test('standalone blocks platform-admin login, prior sessions and admin endpoints while owners still authenticate',async t=>{
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));});
 const start=tokenGenerationCount;
 const badPassword=await request('/users/login',{body:{username:admin.username,password:'wrong-synthetic-password'}});
 assert.equal(badPassword.status,401,'Invalid credentials remain rejected before revealing standalone role policy.');
 const denied=await request('/users/login',{body:{username:admin.username,password:'synthetic-password'}});
 assert.equal(denied.status,403);assert.match(denied.body.message,/platform administrator.*unavailable.*standalone/i);assert.deepEqual(denied.cookies,[]);
 assert.equal(tokenGenerationCount,start,'Denied platform-admin login must not mint or rotate tokens.');

 const oldAccess=jwt.sign({_id:adminId},process.env.ACCESS_TOKEN_SECRET,{expiresIn:'15m'});
 const current=await request('/users/current-user',{token:oldAccess});
 assert.equal(current.status,403,'An existing platform-admin access token cannot enter standalone UI state.');
 const oldRefresh=jwt.sign({_id:adminId},process.env.REFRESH_TOKEN_SECRET,{expiresIn:'7d'});admin.refreshToken=oldRefresh;
 const refresh=await request('/users/refresh-token',{body:{refreshToken:oldRefresh}});
 assert.equal(refresh.status,403,'An existing platform-admin refresh token cannot restore access.');assert.deepEqual(refresh.cookies,[]);
 assert.equal((await request('/admin/shops',{method:'GET',token:oldAccess})).status,404,'Hosted platform-admin endpoints are not mounted in standalone mode.');

 const ownerLogin=await request('/users/login',{body:{username:owner.username,password:'synthetic-password'}});
 assert.equal(ownerLogin.status,200,JSON.stringify(ownerLogin.body));assert.equal(ownerLogin.body.data.user.role,'OWNER');
 assert.equal(ownerLogin.body.data.shopActive,true);assert.ok(ownerLogin.cookies.some(value=>value.startsWith('accessToken=')));
});
