// `next dev` must never connect to a remote (Atlas) database. No connection is attempted here:
// the guard rejects before mongoose.connect, so these addresses are never contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { assertDevelopmentDatabase, databaseHosts, connectDB } from '../../server/db/database.ts';

const remote = [
  'mongodb+srv://user:secret@cluster0.example.mongodb.net/inventory-store',
  'mongodb://user:secret@shard-00-00.example.mongodb.net:27017,shard-00-01.example.mongodb.net:27017/inventory-store?ssl=true',
  'mongodb://127.0.0.1:27018,db.example.com:27017/inventory-store',
  'mongodb://10.0.0.5:27017/inventory-store',
  'mongodb://user:p%40ss@localhost.example.com:27017/inventory-store',
];
const local = [
  'mongodb://127.0.0.1:27018/inventory-store',
  'mongodb://localhost:27018/inventory-store?directConnection=true',
  'mongodb://[::1]:27018/inventory-store',
  'mongodb://user:secret@127.0.0.1:27018,localhost:27019/inventory-store?replicaSet=digishop-dev',
];

test('host parsing ignores credentials, ports and options', () => {
  assert.deepEqual(databaseHosts('mongodb://u:p@a.example.net:1,B.example.net/x?y=1'), ['a.example.net', 'b.example.net']);
  assert.deepEqual(databaseHosts('mongodb://[::1]:27018/x'), ['::1']);
  assert.deepEqual(databaseHosts('mongodb+srv://u:p@cluster0.example.mongodb.net/x'), ['cluster0.example.mongodb.net']);
});

test('development refuses remote and SRV addresses without revealing them', () => {
  for (const uri of remote) assert.throws(() => assertDevelopmentDatabase(uri, 'development'), error => {
    assert.match(error.message, /Refusing to connect: next dev only uses a local MongoDB/);
    assert.ok(!error.message.includes('secret') && !error.message.includes('example'), 'address not in the message');
    return true;
  }, uri);
});

test('development accepts loopback addresses', () => {
  for (const uri of local) assert.doesNotThrow(() => assertDevelopmentDatabase(uri, 'development'), uri);
});

test('production and test are unchanged (no host restriction)', () => {
  for (const env of ['production', 'test', undefined]) for (const uri of remote) assert.doesNotThrow(() => assertDevelopmentDatabase(uri, env));
});

test('connectDB rejects a remote address in development before any connection attempt', async () => {
  const saved = { NODE_ENV: process.env.NODE_ENV, MONGO_DB_URI: process.env.MONGO_DB_URI };
  let connects = 0;
  const original = mongoose.connect;
  mongoose.connect = async () => { connects++; throw new Error('must not connect'); };
  try {
    process.env.NODE_ENV = 'development';
    process.env.MONGO_DB_URI = 'mongodb+srv://user:secret@cluster0.example.mongodb.net';
    await assert.rejects(connectDB(), /Refusing to connect/);
    assert.equal(connects, 0);
  } finally {
    mongoose.connect = original;
    for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});
