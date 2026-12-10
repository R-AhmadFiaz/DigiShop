// Runs the server tests with the same isolated environment the Express backend tests used:
// test secrets, an unreachable MongoDB address, and loopback-only network access.
// Replica-set tests start their own disposable mongod; nothing connects to Atlas.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const guard = path.join(__dirname, 'test-network-guard.cjs').replaceAll('\\', '/');
const env = {
  ...process.env,
  NODE_ENV: 'test',
  MONGO_DB_URI: 'mongodb://127.0.0.1:1',
  OPENAI_API_KEY: 'test-only',
  ACCESS_TOKEN_SECRET: 'local-test-access',
  REFRESH_TOKEN_SECRET: 'local-test-refresh',
  ACCESS_TOKEN_EXPIRY: '15m',
  REFRESH_TOKEN_EXPIRY: '7d',
  NODE_OPTIONS: ((process.env.NODE_OPTIONS || '') + ` --require="${guard}"`).trim(),
};
for (const name of ['CORS_ORIGIN', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) delete env[name];
const files = process.argv.slice(2);
const result = spawnSync(process.execPath, ['--test', ...(files.length ? files : ['tests/server/*.test.mjs', 'tests/server/legacy/*.test.mjs'])], { cwd: root, env, stdio: 'inherit' });
process.exitCode = result.status ?? 1;
