import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {normalizeInvoiceDisplayName, invoiceCustomerDisplayUpdate} from '#server/controllers/invoiceCustomerName.controller.ts';
import {InvoiceCustomerNameCorrection} from '#server/models/invoiceCustomerNameCorrection.model.ts';
import {Order} from '#server/models/order.model.ts';

test('invoice display names are normalized and bounded without changing customer identity', () => {
    assert.equal(normalizeInvoiceDisplayName('  Cafe\u0301 Ali  '), 'Café Ali');
    for (const value of ['', '   ', 'x'.repeat(121), 'name\nother', null]) {
        assert.throws(() => normalizeInvoiceDisplayName(value), /customer name/i);
    }
    assert.ok(Order.schema.path('customerDisplayName'));
    assert.ok(Order.schema.path('customerDisplayRevision'));
    assert.ok(Order.schema.path('customerId'));
});

test('display-name write plan only updates invoice display metadata', () => {
    assert.deepEqual(invoiceCustomerDisplayUpdate('Corrected name'), {
        $set: {customerDisplayName: 'Corrected name'},
        $inc: {customerDisplayRevision: 1}
    });
    const fields = Object.keys(invoiceCustomerDisplayUpdate('Name').$set);
    assert.deepEqual(fields, ['customerDisplayName']);
    assert.ok(!fields.some(field => /customerId|amount|total|stock|ledger|journal|items/i.test(field)));
});

test('correction history is immutable, request-key scoped, and reachable only through owner middleware', () => {
    assert.ok(InvoiceCustomerNameCorrection.schema.path('previousName').options.immutable);
    assert.ok(InvoiceCustomerNameCorrection.schema.path('newName').options.immutable);
    assert.ok(InvoiceCustomerNameCorrection.schema.path('actorId').options.immutable);
    assert.ok(InvoiceCustomerNameCorrection.schema.indexes().some(([keys, options]) =>
        options.unique && keys.shopId && keys.orderId && keys.requestKey));
    const routes = fs.readFileSync('app/api/v2/orders/[orderId]/customer-display-name/route.ts', 'utf8');
    assert.match(routes, /export const PATCH = route\(verifyJWT, verifyShopUser, verifyOwner, correctInvoiceCustomerDisplayName\)/);
    const controller = fs.readFileSync('server/controllers/invoiceCustomerName.controller.ts', 'utf8');
    assert.match(controller, /expectedDisplayRevision/);
    assert.match(controller, /invoiceCustomerDisplayUpdate\(newName\)/);
    assert.match(controller, /prior\.requestHash !== requestHash/);
    assert.doesNotMatch(controller, /CustomerLedger|InvoiceAdjustment|StockLog|BusinessTransaction|FinancialAccount/);
    const access = fs.readFileSync('server/middleware/role.middleware.ts', 'utf8');
    assert.match(access, /invoiceNameCorrection/);
    const history = fs.readFileSync('server/controllers/invoiceAdjustment.controller.ts', 'utf8');
    assert.match(history, /customerNameHistory/);
});
