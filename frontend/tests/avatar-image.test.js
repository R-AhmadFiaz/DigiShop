import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchAvatarImage} from '../src/api/client.js';

test('local avatar fetch uses a bearer token and returns a renderable image object URL',async()=>{
 const originalFetch=globalThis.fetch,originalCreate=URL.createObjectURL;
 let request;
 globalThis.fetch=async(url,options)=>{request={url,options};return new Response(new Blob([new Uint8Array([1])],{type:'image/png'}),{status:200});};
 URL.createObjectURL=()=> 'blob:digishop-avatar';
 try{
  const reference='/api/v2/images/12345678-1234-1234-1234-123456789abc.png';
  assert.equal(await fetchAvatarImage(reference,'synthetic-test-bearer'),'blob:digishop-avatar');
  assert.equal(request.options.headers.get('Authorization'),'Bearer synthetic-test-bearer');
  assert.equal(request.options.credentials,'include');
  await assert.rejects(fetchAvatarImage('/api/v2/images/../../secret.png','token'),/Invalid profile image/);
 }finally{globalThis.fetch=originalFetch;URL.createObjectURL=originalCreate;}
});
