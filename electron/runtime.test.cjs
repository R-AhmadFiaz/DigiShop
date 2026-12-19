'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildLocalMongoUri,isDedicatedMongoConfig,isSameLoopbackOrigin}=require('./runtime.cjs');

test('local Mongo URI encodes credentials and pins loopback database and replica set',()=>{
  const uri=new URL(buildLocalMongoUri('digishopApp','p@ss:/?#% &',27018));
  assert.equal(uri.hostname,'127.0.0.1');
  assert.equal(uri.port,'27018');
  assert.equal(uri.pathname,'/inventory-store');
  assert.equal(decodeURIComponent(uri.username),'digishopApp');
  assert.equal(decodeURIComponent(uri.password),'p@ss:/?#% &');
  assert.equal(uri.searchParams.get('replicaSet'),'digishop-rs');
  assert.equal(uri.searchParams.get('authSource'),'inventory-store');
});

test('Mongo auto-start accepts only the configured authenticated loopback replica set',()=>{
  const valid=`storage:\n  dbPath: 'C:/ProgramData/DigiShop/data'\nsystemLog:\n  path: 'C:/ProgramData/DigiShop/log/mongod.log'\nnet:\n  bindIp: 127.0.0.1\n  port: 27018\nsecurity:\n  authorization: enabled\n  keyFile: 'C:/ProgramData/DigiShop/config/replica.key'\nreplication:\n  replSetName: digishop-rs\n`;
  assert.equal(isDedicatedMongoConfig(valid),true);
  assert.equal(isDedicatedMongoConfig(valid.replace('127.0.0.1','0.0.0.0')),false);
  assert.equal(isDedicatedMongoConfig(valid.replace('authorization: enabled','authorization: disabled')),false);
  assert.equal(isDedicatedMongoConfig(valid.replace('replSetName: digishop-rs','replSetName: unrelated')),false);
  assert.equal(isDedicatedMongoConfig(valid.replace('port: 27018','port: 27017')),false);
});

test('desktop-origin check accepts only the exact HTTP loopback origin',()=>{
  assert.equal(isSameLoopbackOrigin('http://127.0.0.1:43123','127.0.0.1:43123'),true);
  assert.equal(isSameLoopbackOrigin('http://127.0.0.1:43124','127.0.0.1:43123'),false);
  assert.equal(isSameLoopbackOrigin('https://127.0.0.1:43123','127.0.0.1:43123'),false);
  assert.equal(isSameLoopbackOrigin('http://attacker.example:43123','127.0.0.1:43123'),false);
});
