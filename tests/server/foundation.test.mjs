// Phase 1 foundation checks for the Next.js server code. No database connection is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { readExpress } from './support/express-reference.mjs';

process.env.ACCESS_TOKEN_EXPIRY ??= '15m';
process.env.REFRESH_TOKEN_EXPIRY ??= '7d';
const root = path.resolve(import.meta.dirname, '../..');
const files = dir => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.ts')).sort();
const modelFiles = () => files('server/models').filter(f => f.endsWith('.model.ts'));

test('database address keeps the inventory-store database name', async () => {
  const {databaseUri} = await import('../../server/db/database.ts');
  const {DB_NAME} = await import('../../server/constant.ts');
  assert.equal(DB_NAME, 'inventory-store');
  assert.equal(databaseUri('mongodb://127.0.0.1:27018'), 'mongodb://127.0.0.1:27018/inventory-store');
  assert.throws(() => databaseUri(''), /MONGO_DB_URI is not set/);
});

test('all 22 model files load and register the same 24 Mongoose models', async () => {
  const models = modelFiles();
  assert.equal(models.length, 22);
  for (const file of models) await import('../../server/models/' + file);
  assert.deepEqual(mongoose.modelNames().sort(), ['AccountingActivationEvent', 'BusinessBrand', 'BusinessEntity', 'BusinessSetup',
    'BusinessTransaction', 'CapitalEvent', 'Category', 'Customer', 'CustomerLedger', 'Expense', 'ExpenseCategory', 'FinancialAccount',
    'GoodsReceipt', 'InvoiceAdjustment', 'InvoiceCustomerNameCorrection', 'Order', 'Product', 'ProductBrandLink', 'PurchaseOrder',
    'Shop', 'StockLog', 'SupplierCutover', 'SupplierSettlement', 'User']);
});

test('all shared utilities load without Express', async () => {
  const utils = files('server/utils');
  assert.equal(utils.length, 19);
  for (const file of utils) await import('../../server/utils/' + file);
  for (const dir of ['server', 'server/models', 'server/utils', 'server/db', 'server/http', 'server/middleware', 'server/controllers'])
    for (const file of files(dir)) assert.doesNotMatch(fs.readFileSync(path.join(root, dir, file), 'utf8'), /from ['"]express/, file);
});

test('server code matches the Express originals apart from import paths', () => {
  const normalize = s => s.replace(/(['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.js$2').replace(/\(process\.env\.NODE_ENV as string\)/g, 'process.env.NODE_ENV');
  const pairs = [['backend/src/constant.ts', 'server/constant.ts'],
    ...modelFiles().map(f => ['backend/src/models/' + f, 'server/models/' + f]),
    ...files('server/utils').map(f => ['backend/src/utils/' + f, 'server/utils/' + f])];
  for (const [original, copy] of pairs) {
    let expected = readExpress(original);
    // The only content change: an unused Express type import was dropped from the user model.
    if (copy.endsWith('user.model.ts')) expected = expected.replace('import { type Request, type Response, type NextFunction } from "express"\r\n', '');
    let actual = normalize(fs.readFileSync(path.join(root, copy), 'utf8'));
    if (copy.includes('/models/')) {
      // Models import model() from server/db/model (reuses a registered model) instead of mongoose.
      const helper = /import \{ model \} from "\.\.\/db\/model\.js";\r?\n/;
      assert.match(actual, helper, copy);
      actual = actual.replace(helper, '');
      expected = expected.replace(/^(import\s*\{)([^}]*)(\}\s*from\s*(['"])mongoose\4)/m, (_, open, names, close) => {
        const kept = names.split(',').map(name => name.trim()).filter(name => name && name !== 'model');
        return open + (names.startsWith(' ') ? ' ' + kept.join(', ') + ' ' : kept.join(names.includes(', ') ? ', ' : ',')) + close;
      });
    }
    assert.equal(actual, expected, copy);
  }
});
