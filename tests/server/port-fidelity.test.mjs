// The controllers and security middleware are the Express originals (read from Git, see
// support/express-reference.mjs) with only import lines
// (and the multer file type) changed. The Express-library middleware (multer, rate limiters)
// was rewritten in server/http and is covered by the behavior tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listExpress, readExpress } from './support/express-reference.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
// Undo the mechanical port so a copy can be compared with its original.
const normalize = source => source
  .replace(/(from\s+['"]|import\(\s*['"])(\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
  .replace('"../http/asyncHandler.js"', '"../utils/asyncHandler.js"')
  .replace(/from "\.\.\/http\/types\.js"/g, 'from "express"');

test('all 16 controllers are unchanged apart from imports', () => {
  const controllers = listExpress('backend/src/controllers');
  assert.equal(controllers.length, 16);
  for (const file of controllers) {
    let original = readExpress('backend/src/controllers/' + file);
    let copy = normalize(read('server/controllers/' + file));
    if (file === 'user.controller.ts') {
      // req.file is typed as the upload's file instead of multer's.
      copy = copy.replace(', type UploadedFile } from "express"', ' } from "express"').replaceAll('as UploadedFile', 'as Express.Multer.File');
    }
    // asyncHandler's quote style: the original used single or double quotes.
    original = original.replace(/['"]\.\.\/utils\/asyncHandler\.js['"]/g, '"../utils/asyncHandler.js"');
    assert.equal(copy, original, file);
  }
});

test('JWT, shop/subscription/role and admin middleware are unchanged apart from imports', () => {
  for (const name of ['auth', 'role', 'admin', 'subscription']) {
    const file = `${name}.middleware.ts`;
    const original = readExpress('backend/src/middleware/' + file).replace(/['"]\.\.\/utils\/asyncHandler\.js['"]/g, '"../utils/asyncHandler.js"');
    assert.equal(normalize(read('server/middleware/' + file)), original, file);
  }
});

test('the 116 Express endpoints are served by 106 route files', () => {
  // 116 method+path registrations in the Express backend/src/routes (commit 40b71c7).
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true }))
      if (entry.isDirectory()) walk(dir + '/' + entry.name); else if (entry.name === 'route.ts') files.push(dir + '/route.ts');
  })('app/api');
  const served = new Set();
  for (const file of files) {
    const header = read(file).split('\n')[0];
    const match = /^\/\/ ([A-Z, ]+) (\/api\/\S+)/.exec(header);
    if (!match) continue;
    for (const method of match[1].split(', ')) served.add(method + ' ' + match[2]);
  }
  assert.equal(served.size, 116);
  assert.equal(files.length, 106);
});
