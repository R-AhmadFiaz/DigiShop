// Local development database: a single-node MongoDB replica set (transactions need one) on
// 127.0.0.1:27018, with its data in the Git-ignored .dev-db/ folder. Loopback only; it never
// touches Atlas. Keep it running in its own terminal while you use `npm run dev`; Ctrl+C stops it.
//
//   npm run db:dev            (MONGOD_PATH selects a specific mongod.exe; DEV_MONGO_PORT another port)
//
// .env.development.local then needs:  MONGO_DB_URI=mongodb://127.0.0.1:27018
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import mongoose from "mongoose";
import { mongodBinary } from "../tests/server/legacy/mongod-binary.mjs";

const port = Number(process.env.DEV_MONGO_PORT ?? 27018);
const replSet = "digishop-dev";
const root = path.resolve(import.meta.dirname, "..");
const dataDir = path.join(root, ".dev-db", "data");
const address = `mongodb://127.0.0.1:${port}/?directConnection=true`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const listening = () => new Promise(resolve => {
    const socket = net.connect(port, "127.0.0.1", () => { socket.end(); resolve(true); });
    socket.on("error", () => resolve(false));
});

async function admin(command) {
    const connection = await mongoose.createConnection(address, { serverSelectionTimeoutMS: 3000 }).asPromise();
    try { return await connection.db.admin().command(command); } finally { await connection.close(); }
}

// Initiate the replica set once, then wait until this node is the writable primary.
async function ensureReplicaSet() {
    const hello = await admin({ hello: 1 });
    if (hello.setName && hello.setName !== replSet) throw new Error(`Port ${port} runs replica set "${hello.setName}", not ${replSet}.`);
    if (!hello.setName) {
        try { await admin({ replSetInitiate: { _id: replSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } }); }
        catch (error) { if (!/already initialized/i.test(String(error))) throw error; }
    }
    for (let n = 0; !(await admin({ hello: 1 })).isWritablePrimary; n++) {
        if (n > 100) throw new Error("Replica set did not elect a primary.");
        await sleep(200);
    }
}

if (await listening()) {
    await ensureReplicaSet();
    console.log(`Local dev MongoDB is already running: replica set ${replSet} on 127.0.0.1:${port}.`);
    process.exit(0);
}
if (!mongodBinary) throw new Error("No mongod found. Install MongoDB Server or set MONGOD_PATH.");
fs.mkdirSync(dataDir, { recursive: true });
const mongod = spawn(mongodBinary, ["--replSet", replSet, "--bind_ip", "127.0.0.1", "--port", String(port),
    "--dbpath", dataDir, "--logpath", path.join(root, ".dev-db", "mongod.log"), "--logappend"], { stdio: "inherit", windowsHide: true });
mongod.on("exit", code => { console.log(`mongod exited (${code}).`); process.exit(code ?? 0); });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => mongod.kill());

for (let n = 0; !(await listening()); n++) {
    if (n > 100) { mongod.kill(); throw new Error(`mongod did not start; see .dev-db/mongod.log`); }
    await sleep(200);
}
await ensureReplicaSet();
console.log(`Local dev MongoDB ready: replica set ${replSet} on 127.0.0.1:${port} (data in .dev-db/). Ctrl+C to stop.`);
