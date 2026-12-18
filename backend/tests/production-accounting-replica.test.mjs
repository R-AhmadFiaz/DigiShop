import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import jwt from 'jsonwebtoken';
// Deliberately no dotenv file and no externally supplied database URI.
process.env.DOTENV_CONFIG_PATH=path.join(os.tmpdir(),'digishop-activation-no-env');
process.env.NODE_ENV='production';
process.env.ACCESS_TOKEN_SECRET='isolated-production-accounting-test';
process.env.REFRESH_TOKEN_SECRET='isolated-production-refresh-test';
process.env.ACCESS_TOKEN_EXPIRY='15m';process.env.REFRESH_TOKEN_EXPIRY='7d';process.env.OPENAI_API_KEY='test-only';
delete process.env.BUSINESS_ACCOUNTING_ENABLED;delete process.env.BUSINESS_ACCOUNTING_PRODUCTION_ALLOWED;
const {app}=await import('../dist/app.js');
const {Shop}=await import('../dist/models/shop.model.js');
const {User}=await import('../dist/models/user.model.js');
const {Product}=await import('../dist/models/product.model.js');
const {Category}=await import('../dist/models/category.model.js');
const {StockLog}=await import('../dist/models/stockLog.model.js');
const {Customer}=await import('../dist/models/customer.model.js');
const {Order}=await import('../dist/models/order.model.js');
const {InvoiceAdjustment}=await import('../dist/models/invoiceAdjustment.model.js');
const {BusinessTransaction}=await import('../dist/models/businessTransaction.model.js');
const {FinancialAccount}=await import('../dist/models/financialAccount.model.js');
const {AccountingActivationEvent}=await import('../dist/models/accountingActivationEvent.model.js');
import {mongodBinary} from './mongod-binary.mjs';
const binary=mongodBinary;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

await test('production activation: actual HTTP and disposable loopback replica set',{skip:!existsSync(binary)},async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'digishop-production-activation-'));
  const finder=net.createServer();await new Promise(r=>finder.listen(0,'127.0.0.1',r));const port=finder.address().port;await new Promise(r=>finder.close(r));
  const mongo=spawn(binary,['--dbpath',temp,'--bind_ip','127.0.0.1','--port',String(port),'--replSet','activationTest','--logpath',path.join(temp,'mongo.log')],{windowsHide:true,stdio:'ignore'});
  let server;
  try{
    for(let n=0;;n++){try{await mongoose.connect(`mongodb://127.0.0.1:${port}/production_activation_test?directConnection=true`,{serverSelectionTimeoutMS:500,autoCreate:false,autoIndex:false});break;}catch(e){if(n>40)throw e;await sleep(100);}}
    await mongoose.connection.db.admin().command({replSetInitiate:{_id:'activationTest',members:[{_id:0,host:`127.0.0.1:${port}`}]}});
    for(let n=0;!(await mongoose.connection.db.admin().command({hello:1})).isWritablePrimary;n++){if(n>200)throw Error('No primary');await sleep(100);}
    assert.equal(mongoose.connection.host,'127.0.0.1');assert.equal(mongoose.connection.name,'production_activation_test');
    for(const model of Object.values(mongoose.models)){await model.createCollection();await model.createIndexes();}
    async function fixture(name,phone){const _id=new mongoose.Types.ObjectId(),shop=await Shop.create({ownerId:_id,name,address:'Local test',contactNo:phone,subscriptionActive:true,subscriptionExpiry:new Date(Date.now()+86400000)}),owner=await User.create({_id,shopId:shop._id,username:name,email:name+'@activation.test',password:'testing123',role:'OWNER'});return {shop,owner};}
    const a=await fixture('activationowner','03111111111'),b=await fixture('unactivatedowner','03222222222');
    const cashier=await User.create({shopId:a.shop._id,username:'activationcashier',email:'cashier@activation.test',password:'testing123',role:'CASHIER'});
    const admin=await User.create({username:'activationadmin',email:'admin@activation.test',password:'testing123',role:'ADMIN'});
    const product=await Product.create({shopId:a.shop._id,name:'Cable',slug:'cable',brand:'Wire',category:new mongoose.Types.ObjectId(),stockQuantity:100,costPrice:2,retailPrice:10,wholesalePrice:8,unit:'pcs'});
    const customer=await Customer.create({shopId:a.shop._id,name:'Customer',phoneNo:'03333333333'});
    server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    async function http(method,url,body,user=a.owner){const r=await fetch(`http://127.0.0.1:${server.address().port}/api/v2${url}`,{method,headers:{Authorization:'Bearer '+jwt.sign({_id:user._id},process.env.ACCESS_TOKEN_SECRET),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
    await t.test('opening inventory and its stock movement record commit or roll back together',async()=>{
      const category=await Category.create({name:'Opening stock test',slug:'opening-stock-test',shopId:a.shop._id});
      const input={name:'Opening inventory test',brand:'Local',category:String(category._id),unit:'pcs',costPrice:2,retailPrice:5,stockQuantity:7,minStockThreshold:1};
      const created=await http('POST','/products/create-product',input);assert.equal(created.status,201);
      const saved=created.body.data.product;const movement=await StockLog.findOne({productId:saved._id,reason:'OPENING_STOCK'});assert.equal(movement.quantityDelta,7);assert.equal(String(movement.createdBy),String(a.owner._id));
      const originalCreate=StockLog.create;StockLog.create=async()=>{throw Error('Synthetic opening-stock audit failure')};
      try{assert.equal((await http('POST','/products/create-product',{...input,name:'Rolled back opening product'})).status,500);}finally{StockLog.create=originalCreate;}
      assert.equal(await Product.countDocuments({shopId:a.shop._id,name:'Rolled back opening product'}),0);
      await StockLog.deleteMany({productId:saved._id});await Product.deleteOne({_id:saved._id});await Category.deleteOne({_id:category._id});
    });
    const ok=r=>{assert.ok(r.status>=200&&r.status<300,JSON.stringify(r));return r.body.data;};
    const root='/accounts/activation';let revision=0,preview,setup,cash,bank,confirmBody;
    let serial=0,legacyInvoice;
    const action=(operation,body={},user=a.owner)=>http('POST',root+'/'+operation,{expectedRevision:revision,requestKey:'activation-request-'+(++serial),reason:'Owner reviewed isolated test evidence',...body},user);
    const sale=(extra={},user=a.owner)=>http('POST','/orders/create-order',{items:[{productId:String(product._id),quantity:1}],saleType:'RETAIL',paidAmount:10,...extra},user);
    const balance=async account=>ok(await http('GET','/accounts/financial/'+account._id)).balanceMinor;

    await t.test('disabled default preserves ordinary POS and cannot activate with either permission missing',async()=>{
      assert.equal(ok(await http('GET',root)).state,'DISABLED');
      const invoice=ok(await sale());assert.equal(invoice.accountingMode,undefined);legacyInvoice=invoice;
      assert.equal((await action('prepare',{strategy:'CLEAN_START',confirmation:'PREPARE ACCOUNTING'})).status,503);
      process.env.BUSINESS_ACCOUNTING_ENABLED='true';
      assert.equal((await action('prepare',{strategy:'CLEAN_START',confirmation:'PREPARE ACCOUNTING'})).status,503);
      process.env.BUSINESS_ACCOUNTING_PRODUCTION_ALLOWED='true';
    });
    await t.test('OWNER only; per-shop preparation freezes business changes without touching stock',async()=>{
      for(const user of [cashier,admin])assert.equal((await action('prepare',{strategy:'CLEAN_START',confirmation:'PREPARE ACCOUNTING'},user)).status,403);
      revision=ok(await action('prepare',{strategy:'CLEAN_START',confirmation:'PREPARE ACCOUNTING'})).revision;
      const before=(await Product.findById(product._id)).stockQuantity;
      assert.equal((await sale()).status,409);assert.equal((await sale({},cashier)).status,409);
      assert.equal((await Product.findById(product._id)).stockQuantity,before);
      assert.equal(ok(await http('GET',root,undefined,b.owner)).state,'DISABLED');
      const another=await Product.create({shopId:b.shop._id,name:'Other cable',slug:'other',brand:'Other',category:new mongoose.Types.ObjectId(),stockQuantity:4,costPrice:2,retailPrice:10,unit:'pcs'});
      assert.equal((await sale({items:[{productId:String(another._id),quantity:1}]},b.owner)).status,201);
      preview=ok(await http('POST',root+'/preview',{}));assert.equal(preview.ready,false);
    });
    await t.test('owner-confirmed openings reuse current inventory and existing customer authority',async()=>{
      cash=ok(await http('POST','/accounts/financial',{code:'TILL',name:'Till',kind:'CASH'}));
      bank=ok(await http('POST','/accounts/financial',{code:'BANK',name:'Bank',kind:'BANK'}));
      const cutoffAt=new Date().toISOString(),stock=(await Product.findById(product._id)).stockQuantity;
      const input={cutoffAt,reason:'Counted inventory and money, no demo debts carried',cash:[{accountId:cash._id,amountMinor:100000},{accountId:bank._id,amountMinor:0}],suppliers:[],expectedNetAssetsMinor:100000+stock*200,acknowledgeLegacyCustomerBalances:true,acknowledgeUnallocatedEquity:true};
      setup=ok(await http('PUT','/accounts/existing-setup',{expectedRevision:0,input})).setup;
      const review=ok(await http('POST','/accounts/existing-setup/preview',{expectedRevision:setup.revision}));
      assert.deepEqual(review.evidence.blockers,[]);
      setup=ok(await http('POST','/accounts/existing-setup/confirm',{expectedRevision:review.setup.revision,requestKey:'activation-opening-confirm',previewToken:review.previewToken,confirmation:'CONFIRM EXISTING BUSINESS SETUP'})).setup;
      assert.equal(setup.state,'CONFIRMED');assert.equal((await Product.findById(product._id)).stockQuantity,stock);
      assert.equal((await Customer.findById(customer._id)).remainingMoney,0);
    });
    await t.test('clean start rejects nonzero demo balances without clearing them',async()=>{
      await Customer.updateOne({_id:customer._id},{$set:{remainingMoney:20}});
      preview=ok(await http('POST',root+'/preview',{}));assert.equal(preview.ready,false);
      assert.ok(preview.blockers.some(b=>/Customer|customer/.test(b)));
      assert.equal((await Customer.findById(customer._id)).remainingMoney,20);
      // Test-only restoration of the deliberately corrupt fixture, never a production cleanup.
      await Customer.updateOne({_id:customer._id},{$set:{remainingMoney:0}});
    });
    await t.test('preview fingerprint and expiry reject stale confirmation; activation is atomic and idempotent',async()=>{
      preview=ok(await http('POST',root+'/preview',{}));assert.equal(preview.ready,true,JSON.stringify(preview.blockers));
      confirmBody={expectedRevision:revision,requestKey:'activate-exact-request',reason:'Confirmed opening evidence',confirmation:'ACTIVATE ACCOUNTING',previewToken:preview.previewToken,expiresAt:preview.expiresAt};
      assert.equal((await http('POST',root+'/confirm',{...confirmBody,expiresAt:'2000-01-01T00:00:00.000Z'})).status,409);
      assert.equal((await http('POST',root+'/confirm',{...confirmBody,previewToken:'é'.repeat(64)})).status,409);
      const originalCreate=AccountingActivationEvent.create;
      AccountingActivationEvent.create=async()=>{throw new Error('Injected local activation audit failure');};
      try{assert.equal((await http('POST',root+'/confirm',confirmBody)).status,500);}finally{AccountingActivationEvent.create=originalCreate;}
      assert.equal(ok(await http('GET',root)).state,'PREPARING');
      assert.equal(await AccountingActivationEvent.countDocuments({operation:'confirm'}),0);
      const results=await Promise.all([http('POST',root+'/confirm',confirmBody),http('POST',root+'/confirm',confirmBody)]);
      assert.ok(results.some(r=>r.status===200));assert.ok(results.every(r=>[200,409].includes(r.status)));
      revision=ok(await http('POST',root+'/confirm',confirmBody)).revision;
      assert.equal(await AccountingActivationEvent.countDocuments({shopId:a.shop._id,operation:'confirm'}),1);
      assert.equal(ok(await http('GET',root)).state,'ACTIVE');assert.equal(await balance(cash),100000);
    });
    await t.test('production OWNER/CASHIER sales post exactly once with LIVE source; failed routing rolls back',async()=>{
      const before=await balance(cash),stock=(await Product.findById(product._id)).stockQuantity;
      assert.equal((await sale({requestKey:'sale-no-routing'})).status,400);
      assert.equal((await Product.findById(product._id)).stockQuantity,stock);assert.equal(await balance(cash),before);
      for(const user of [a.owner,cashier]){
        const body={requestKey:'production-sale-'+user.role,receiptAccountId:String(cash._id)};
        const invoice=ok(await sale(body,user));assert.equal(invoice.accountingMode,'LIVE');
        assert.equal((await InvoiceAdjustment.findOne({orderId:invoice._id,kind:'SALE'})).cashRouting.mode,'LIVE');
        assert.equal(ok(await sale(body,user))._id,invoice._id);
      }
      assert.equal(await balance(cash),before+2000);assert.equal((await Product.findById(product._id)).stockQuantity,stock-2);
      assert.equal((await http('GET','/accounts/transactions',undefined,cashier)).status,403);
      const register=ok(await http('GET','/accounts/transactions'));assert.equal(register.coverage.livePostingEnabled,true);
    });
    await t.test('clean-start historical demo invoices cannot create future refunds or debt changes',async()=>{
      const detail=ok(await http('GET','/orders/'+legacyInvoice._id));
      assert.equal(detail.eligibility?.adjustmentEligible??detail.adjustmentEligible,false);
      const result=await http('POST','/orders/'+legacyInvoice._id+'/adjustments/preview',{requestKey:'legacy-demo-return',expectedRevision:0,reason:'Attempt to refund demo invoice',returns:[],additions:[]});
      assert.equal(result.status,409);
    });
    await t.test('production expenses and partner capital use existing balanced posting/reversal engines',async()=>{
      const before=await balance(cash);
      const category=ok(await http('POST','/accounts/expenses/categories',{name:'Electricity'}));
      const expense=ok(await http('POST','/accounts/expenses',{requestKey:'production-expense',amountMinor:1000,categoryId:category._id,accountId:cash._id,occurredAt:new Date().toISOString(),description:'Real test bill',reference:'PROD-BILL'})).expense;
      assert.equal(await balance(cash),before-1000);
      ok(await http('POST','/accounts/expenses/'+expense._id+'/reverse',{requestKey:'production-expense-reverse',occurredAt:new Date().toISOString(),description:'Funds actually returned',confirmation:'CONFIRM EXPENSE REVERSAL'}));
      assert.equal(await balance(cash),before);
      const partner=ok(await http('POST','/accounts/partners',{key:'owner-partner',name:'Shop owner'}));
      const movement=ok(await http('POST','/accounts/capital',{requestKey:'production-capital',partnerId:partner._id,direction:'CONTRIBUTION',amountMinor:2000,accountId:cash._id,occurredAt:new Date().toISOString(),description:'Actual contribution received',reference:'PROD-CAP'}));
      assert.equal(await balance(cash),before+2000);
      const event=movement.event??movement.capitalEvent;
      assert.ok(event,'capital API returns source event');
      ok(await http('POST','/accounts/capital/'+event._id+'/reverse',{requestKey:'production-capital-reverse',occurredAt:new Date().toISOString(),description:'Contribution returned',confirmation:'CONFIRM CAPITAL REVERSAL'}));
      assert.equal(await balance(cash),before);
      assert.equal((await http('POST','/accounts/expenses',{requestKey:'cashier-not-expense'},cashier)).status,403);
    });
    await t.test('production supplier cutover, receipts, payments, credit and refunds reconcile',async()=>{
      const supplier=ok(await http('POST','/accounts/entities',{key:'production-supplier',name:'Eagle Cables',roles:['SUPPLIER','COMPANY']}));
      const account=async(kind,code,extra={})=>ok(await http('POST','/accounts/financial',{kind,code,name:code,...extra}));
      const ap=await account('SUPPLIER_PAYABLE','EAGLE-AP',{entityId:supplier._id}),offset=await account('PURCHASES_CLEARING','GOODS-OFFSET');
      const equity=await FinancialAccount.findOne({shopId:a.shop._id,code:'EXISTING_SETUP_EQUITY'});
      const base='/accounts/suppliers/'+supplier._id;
      const cutover=ok(await http('GET',base+'/cutover-preview'));
      ok(await http('POST',base+'/cutover',{requestKey:'production-supplier-opening',confirmation:'CONFIRM SUPPLIER OPENING',cutoffAt:new Date().toISOString(),payableAccountId:ap._id,offsetAccountId:offset._id,equityAccountId:String(equity._id),openingBalanceMinor:0,otherOpeningMinor:0,reviews:[],evidenceDigest:cutover.evidenceDigest,reason:'Verified zero pre-start supplier debt'}));
      let po=ok(await http('POST','/purchases',{requestKey:'production-purchase',supplierId:supplier._id,items:[{productId:String(product._id),quantity:5,unitCostMinor:200}]})).purchaseOrder;
      po=ok(await http('POST','/purchases/'+po._id+'/confirm',{requestKey:'production-purchase-confirm',expectedRevision:po.revision})).purchaseOrder;
      const stock=(await Product.findById(product._id)).stockQuantity;
      const receipt=ok(await http('POST','/purchases/'+po._id+'/receipts',{requestKey:'production-goods',expectedRevision:po.revision,items:[{productId:String(product._id),quantity:5}]})).receipt;
      assert.equal((await Product.findById(product._id)).stockQuantity,stock+5);
      assert.equal(ok(await http('GET',base+'/balance')).balanceMinor,1000);
      const before=await balance(cash);
      ok(await http('POST',base+'/payments',{requestKey:'production-supplier-payment',amountMinor:1000,accountId:cash._id,reference:'EAGLE-PAYMENT',occurredAt:new Date().toISOString(),reason:'Supplier actually paid'}));
      assert.equal(await balance(cash),before-1000);
      ok(await http('POST',base+'/returns',{requestKey:'production-goods-return',receiptId:receipt._id,items:[{productId:String(product._id),quantity:2}],reference:'EAGLE-RETURN',occurredAt:new Date().toISOString(),reason:'Supplier accepted goods back'}));
      const position=ok(await http('GET',base+'/balance'));assert.equal(position.balanceMinor,0);assert.equal(position.creditMinor,400);
      ok(await http('POST',base+'/refunds',{requestKey:'production-supplier-refund',amountMinor:400,accountId:cash._id,reference:'EAGLE-REFUND',occurredAt:new Date().toISOString(),reason:'Actual supplier refund received',confirmation:'CONFIRM SUPPLIER REFUND RECEIVED'}));
      assert.equal(await balance(cash),before-600);assert.equal(ok(await http('GET',base+'/balance')).creditMinor,0);
      assert.equal(ok(await http('GET',base+'/reconciliation')).authoritative,true);
    });
    await t.test('additional cash/bank enrollment is explicit, isolated and idempotent',async()=>{
      const next=ok(await http('POST','/accounts/financial',{code:'NEWBANK',name:'Additional bank',kind:'BANK'}));
      const body={expectedRevision:revision,requestKey:'enroll-additional-bank',reason:'Verified actual bank statement',confirmation:'ENROLL ACCOUNT',accountId:next._id,amountMinor:5000};
      const result=ok(await http('POST',root+'/enroll',body));revision=result.revision;
      assert.equal(ok(await http('POST',root+'/enroll',body)).replayed,true);assert.equal(await balance(next),5000);
      const selector=ok(await http('GET','/orders/payment-accounts',undefined,cashier));assert.ok(selector.accounts.some(a=>String(a._id)===String(next._id)));
      assert.equal((await action('enroll',{accountId:cash._id,amountMinor:999,confirmation:'ENROLL ACCOUNT'})).status,409);
      assert.equal((await action('enroll',{accountId:next._id,amountMinor:0,confirmation:'ENROLL ACCOUNT'},b.owner)).status,409);
    });
    await t.test('production debt, additional payments, mixed refunds and cashier credit redemption keep existing authorities',async()=>{
      const before=await balance(cash),stock=(await Product.findById(product._id)).stockQuantity;
      let invoice=ok(await sale({paidAmount:4,customerId:String(customer._id),receiptAccountId:cash._id,requestKey:'production-partial-sale'}));
      assert.equal((await Customer.findById(customer._id)).remainingMoney,6);
      async function mutate(kind,input){
        const url='/orders/'+invoice._id+'/'+kind;
        const preview=ok(await http('POST',url+'/preview',input));
        const result=ok(await http('POST',url,{...input,confirmationToken:preview.confirmationToken}));
        invoice=(await Order.findById(invoice._id)).toObject();return result;
      }
      await mutate('payments',{requestKey:'production-additional-payment',expectedRevision:0,reason:'Additional money received',cashReceivedAmount:2,receiptAccountId:cash._id});
      assert.equal((await Customer.findById(customer._id)).remainingMoney,4);
      await mutate('adjustments',{requestKey:'production-mixed-refund',expectedRevision:1,reason:'Full return with actual cash refund and store credit',returns:[{lineId:invoice.items[0].lineId,quantity:1,disposition:'RESTOCK'}],additions:[],cashRefundAmount:4,creditIssueAmount:2,refundAccountId:cash._id});
      const updated=await Customer.findById(customer._id);assert.equal(updated.remainingMoney,0);assert.equal(updated.storeCreditBalanceMinor,200);
      assert.equal(await balance(cash),before+200);assert.equal((await Product.findById(product._id)).stockQuantity,stock);
      ok(await sale({paidAmount:8,creditAmount:2,customerId:String(customer._id),receiptAccountId:cash._id,requestKey:'production-cashier-credit-redemption'},cashier));
      assert.equal((await Customer.findById(customer._id)).storeCreditBalanceMinor,0);assert.equal(await balance(cash),before+1000);
      // Legitimate post-activation debt must survive pause/resume without being mistaken for demo debt.
      ok(await sale({paidAmount:0,customerId:String(customer._id),requestKey:'production-current-debt'}));
      assert.equal((await Customer.findById(customer._id)).remainingMoney,10);
    });
    await t.test('server kill switch and OWNER pause never fall back to unposted POS; resume requires fresh review',async()=>{
      const before=await balance(cash),count=await Order.countDocuments({shopId:a.shop._id});
      delete process.env.BUSINESS_ACCOUNTING_PRODUCTION_ALLOWED;
      assert.equal((await sale({requestKey:'paused-server-sale',receiptAccountId:cash._id})).status,503);
      revision=ok(await action('pause',{confirmation:'PAUSE ACCOUNTING'})).revision;
      assert.equal((await sale()).status,409);assert.equal(await Order.countDocuments({shopId:a.shop._id}),count);
      process.env.BUSINESS_ACCOUNTING_PRODUCTION_ALLOWED='true';
      preview=ok(await http('POST',root+'/preview',{}));assert.equal(preview.ready,true,JSON.stringify(preview.blockers));
      revision=ok(await action('resume',{confirmation:'ACTIVATE ACCOUNTING',previewToken:preview.previewToken,expiresAt:preview.expiresAt})).revision;
      assert.equal(await balance(cash),before);
    });
    await t.test('immutable audit records and balanced postings remain intact',async()=>{
      const event=await AccountingActivationEvent.findOne({shopId:a.shop._id});
      event.reason='forged';await assert.rejects(()=>event.save(),/immutable/);
      for(const journal of await BusinessTransaction.find({shopId:a.shop._id})){assert.equal(journal.postings.reduce((n,p)=>n+BigInt(p.debitMinor),0n),journal.postings.reduce((n,p)=>n+BigInt(p.creditMinor),0n));}
      assert.equal(await BusinessTransaction.countDocuments({shopId:b.shop._id}),0);
      const report=ok(await http('GET','/accounts/reports?from='+encodeURIComponent(new Date(Date.now()-86400000).toISOString())+'&to='+encodeURIComponent(new Date(Date.now()+86400000).toISOString())));
      const currentShop=await Shop.findById(a.shop._id);
      const current=await Order.find({shopId:a.shop._id,type:'INVOICE',createdAt:{$gt:currentShop.accounting.cutoffAt}});
      assert.equal(report.sales.revenueMinor,current.reduce((sum,o)=>sum+Math.round(o.totalPrice*100),0));
      assert.match(report.sales.coverageMessage,/Original Sales and AI histories remain unchanged/);
    });
    await t.test('explicit reconciliation retains genuine legacy debt and posts only a new post-cutover payment',async()=>{
      const c=await fixture('reconciledowner','03444444444');
      const p=await Product.create({shopId:c.shop._id,name:'Existing switch',slug:'switch',brand:'Switch',category:new mongoose.Types.ObjectId(),stockQuantity:5,costPrice:2,retailPrice:10,unit:'pcs'});
      const buyer=await Customer.create({shopId:c.shop._id,name:'Existing genuine customer',phoneNo:'03555555555'});
      const legacy=ok(await http('POST','/orders/create-order',{items:[{productId:String(p._id),quantity:1}],saleType:'RETAIL',paidAmount:0,customerId:String(buyer._id)},c.owner));
      ok(await http('POST',root+'/prepare',{expectedRevision:0,requestKey:'reconcile-prepare',reason:'Retain verified genuine debt',strategy:'RECONCILE',confirmation:'PREPARE ACCOUNTING'},c.owner));
      const till=ok(await http('POST','/accounts/financial',{code:'REAL-TILL',name:'Real till',kind:'CASH'},c.owner));
      let draft=ok(await http('PUT','/accounts/existing-setup',{expectedRevision:0,input:{cutoffAt:new Date().toISOString(),reason:'Existing genuine trading evidence',cash:[{accountId:till._id,amountMinor:1000}],suppliers:[],expectedNetAssetsMinor:2800,acknowledgeLegacyCustomerBalances:true,acknowledgeUnallocatedEquity:true}},c.owner));
      draft=ok(await http('POST','/accounts/existing-setup/preview',{expectedRevision:draft.setup.revision},c.owner));assert.deepEqual(draft.evidence.blockers,[]);
      ok(await http('POST','/accounts/existing-setup/confirm',{expectedRevision:draft.setup.revision,previewToken:draft.previewToken,requestKey:'reconcile-confirm-openings',confirmation:'CONFIRM EXISTING BUSINESS SETUP'},c.owner));
      const ready=ok(await http('POST',root+'/preview',{},c.owner));assert.equal(ready.ready,true,JSON.stringify(ready.blockers));
      ok(await http('POST',root+'/confirm',{expectedRevision:1,requestKey:'reconcile-activate',reason:'Verified balance carried explicitly',previewToken:ready.previewToken,expiresAt:ready.expiresAt,confirmation:'ACTIVATE ACCOUNTING'},c.owner));
      assert.equal((await Customer.findById(buyer._id)).remainingMoney,10);
      const url='/orders/'+legacy._id+'/payments',body={requestKey:'reconcile-real-payment',expectedRevision:0,reason:'Actual new payment received',cashReceivedAmount:2,receiptAccountId:till._id};
      const payment=ok(await http('POST',url+'/preview',body,c.owner));
      ok(await http('POST',url,{...body,confirmationToken:payment.confirmationToken},c.owner));
      assert.equal((await Customer.findById(buyer._id)).remainingMoney,8);
      assert.equal(ok(await http('GET','/accounts/financial/'+till._id,undefined,c.owner)).balanceMinor,1200);
      assert.equal(await InvoiceAdjustment.countDocuments({orderId:legacy._id,kind:'SALE'}),0);
      assert.equal(await BusinessTransaction.countDocuments({shopId:c.shop._id,'source.kind':'INVOICE_RECEIPT'}),1);
    });
    await t.test('brand-new PREPARING shop accepts zero cash and explicitly confirms empty inventory without activating',async()=>{
      const fresh=await fixture('zeroshopowner','03666666666'),shopId=fresh.shop._id;
      ok(await http('POST',root+'/prepare',{expectedRevision:0,requestKey:'zero-shop-prepare',reason:'Brand-new shop with no historical activity',strategy:'CLEAN_START',confirmation:'PREPARE ACCOUNTING'},fresh.owner));
      const cash=ok(await http('POST','/accounts/financial',{code:'MAIN-CASH',name:'main cash',kind:'CASH'},fresh.owner));
      const input={cutoffAt:new Date().toISOString(),reason:'New shop with no opening stock or money',cash:[{accountId:cash._id,amountMinor:0}],suppliers:[],expectedNetAssetsMinor:0,acknowledgeLegacyCustomerBalances:true,acknowledgeUnallocatedEquity:true};
      assert.equal((await http('PUT','/accounts/existing-setup',{expectedRevision:0,input:{...input,cash:[{accountId:cash._id,amountMinor:-1}]}},fresh.owner)).status,400);
      assert.equal((await http('PUT','/accounts/existing-setup',{expectedRevision:0,input:{...input,cash:[{accountId:cash._id,amountMinor:null}]}},fresh.owner)).status,400);
      const saved=ok(await http('PUT','/accounts/existing-setup',{expectedRevision:0,input},fresh.owner));
      assert.equal(saved.setup.state,'DRAFT');assert.equal(saved.setup.input.cash[0].amountMinor,0);assert.equal(saved.setup.input.expectedNetAssetsMinor,0);
      assert.equal(saved.evidence.cash[0].declaredMinor,0);assert.equal(saved.evidence.cash[0].status,'INCOMPLETE');
      assert.equal(saved.evidence.inventoryStatus,'REVIEW_REQUIRED');assert.deepEqual(saved.evidence.inventory,[]);assert.deepEqual(saved.evidence.blockers,[]);
      const restored=ok(await http('GET','/accounts/existing-setup',undefined,fresh.owner));assert.equal(restored.setup.input.cash[0].amountMinor,0);
      assert.equal(await BusinessTransaction.countDocuments({shopId}),0);
      const reviewed=ok(await http('POST','/accounts/existing-setup/preview',{expectedRevision:restored.setup.revision},fresh.owner));
      assert.equal(reviewed.evidence.totals.inventoryMinor,0);assert.equal(reviewed.evidence.totals.netAssetsMinor,0);assert.equal(reviewed.evidence.totals.differenceMinor,0);assert.deepEqual(reviewed.evidence.blockers,[]);
      const confirm={expectedRevision:reviewed.expectedRevision,previewToken:reviewed.previewToken,requestKey:'zero-shop-confirm',confirmation:'CONFIRM EXISTING BUSINESS SETUP'};
      const confirmed=ok(await http('POST','/accounts/existing-setup/confirm',confirm,fresh.owner));assert.equal(confirmed.setup.state,'CONFIRMED');assert.equal(confirmed.setup.review.evidence.inventoryStatus,'COMPLETE');
      assert.equal(ok(await http('POST','/accounts/existing-setup/confirm',confirm,fresh.owner)).replayed,true);
      assert.equal(ok(await http('GET','/accounts/financial/'+cash._id,undefined,fresh.owner)).balanceMinor,0);
      for(const model of [Product,Customer,Order,BusinessTransaction,mongoose.models.StockLog])assert.equal(await model.countDocuments({shopId}),0);
      assert.equal((await Shop.findById(shopId)).accounting.state,'PREPARING');
      assert.equal(ok(await http('POST',root+'/preview',{},fresh.owner)).ready,true);
      assert.equal((await Shop.findById(shopId)).accounting.state,'PREPARING');
    });
    await t.test('category ampersands and duplicate isolation, including obsolete global indexes',async()=>{
      const {Category}=await import('../dist/models/category.model.js');
      const create=(name,user=a.owner)=>http('POST','/categories/create-category',{name},user);
      const first=ok(await create('Wire&Cables')).category;
      assert.equal(first.name,'Wire&Cables');assert.equal(first.slug,'wireandcables');
      // Reproduce a legacy global index before any cross-shop duplicates exist.
      await Category.collection.dropIndex('slug_1');
      await Category.collection.createIndex({slug:1},{unique:true,name:'slug_1'});
      const blocked=await create('Wire&Cables',b.owner);
      assert.equal(blocked.status,409);assert.match(blocked.body.message,/index configuration/);
      await Category.collection.dropIndex('slug_1');
      await Category.collection.createIndex({slug:1},{name:'slug_1'});
      const second=ok(await create('Wire&Cables',b.owner)).category;
      assert.notEqual(first._id,second._id);
      assert.equal((await create(' Wire&Cables ')).status,409);
      assert.equal((await create('WireandCables')).status,409);
      assert.equal((await create(42)).status,400);
      const listed=ok(await http('GET','/categories/')).categories;
      assert.ok(listed.some(c=>c._id===first._id));assert.ok(!listed.some(c=>c._id===second._id));
      assert.equal((await http('POST','/products/create-product',{name:'Foreign category',brand:'Eagle',category:second._id,unit:'pcs',costPrice:1,retailPrice:2,stockQuantity:0})).status,404);
      const race=await Promise.all([create('Race&Cables'),create('Race&Cables')]);
      assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
      assert.equal(await Category.countDocuments({shopId:a.shop._id,slug:'raceandcables'}),1);
      assert.equal((await Category.findById(first._id)).name,'Wire&Cables');
    });
    await t.test('activated zero-cash shop enrolls new supplier and receives 5+5 coils atomically',async()=>{
      const {BusinessEntity}=await import('../dist/models/businessEntity.model.js');
      const {GoodsReceipt}=await import('../dist/models/goodsReceipt.model.js');
      const {SupplierCutover}=await import('../dist/models/supplierCutover.model.js');
      const fresh=await User.findOne({username:'zeroshopowner'}),shopId=fresh.shopId;
      const user=fresh,root='/accounts/activation';
      const preview=ok(await http('POST',root+'/preview',{},user));
      ok(await http('POST',root+'/confirm',{expectedRevision:preview.expectedRevision,requestKey:'zero-start-activate',reason:'Confirmed new shop',confirmation:'ACTIVATE ACCOUNTING',previewToken:preview.previewToken,expiresAt:preview.expiresAt},user));
      const supplier=ok(await http('POST','/accounts/entities',{key:'eagle',name:'Eagle Cables',roles:['COMPANY','SUPPLIER']},user));
      const supplierId=String(supplier._id),base='/accounts/suppliers/'+supplierId;
      assert.ok(await BusinessEntity.exists({_id:supplierId,shopId}));
      const p=await Product.create({shopId,name:'3/29 Black Coil',slug:'3-29-black-coil',brand:'Eagle',category:new mongoose.Types.ObjectId(),unit:'coil',costPrice:3000,retailPrice:3500,stockQuantity:0});
      let po=ok(await http('POST','/purchases/',{requestKey:'fresh-coils-purchase',supplierId,items:[{productId:String(p._id),quantity:10,unitCostMinor:300000}]},user)).purchaseOrder;
      po=ok(await http('POST','/purchases/'+po._id+'/confirm',{requestKey:'fresh-coils-confirm',expectedRevision:po.revision},user)).purchaseOrder;
      const receive={requestKey:'fresh-coils-first',expectedRevision:po.revision,items:[{productId:String(p._id),quantity:5}]};
      assert.equal((await http('POST','/purchases/'+po._id+'/receipts',receive,user)).status,409);
      assert.equal((await Product.findById(p._id)).stockQuantity,0);assert.equal(await GoodsReceipt.countDocuments({shopId}),0);assert.equal(await mongoose.models.StockLog.countDocuments({shopId}),0);
      const evidence=ok(await http('GET',base+'/cutover-preview',undefined,user));
      const enrollment={requestKey:'fresh-supplier-enroll',confirmation:'CONFIRM SUPPLIER OPENING',enrollNewSupplier:true,cutoffAt:new Date().toISOString(),openingBalanceMinor:0,otherOpeningMinor:0,reviews:[],evidenceDigest:evidence.evidenceDigest,reason:'Owner verified no earlier debt or deliveries'};
      assert.equal((await http('POST',base+'/cutover',{...enrollment,openingBalanceMinor:1},user)).status,400);
      const accountCount=await FinancialAccount.countDocuments({shopId});
      assert.equal((await http('POST',base+'/cutover',{...enrollment,evidenceDigest:'stale'},user)).status,409);
      assert.equal(await FinancialAccount.countDocuments({shopId}),accountCount);assert.equal(await SupplierCutover.countDocuments({shopId}),0);
      assert.equal((await http('POST',base+'/cutover',enrollment,cashier)).status,403);
      // Same codes but uppercase display names, as created by the existing UI.
      for(const [kind,prefix] of [['SUPPLIER_PAYABLE','AP_'],['PURCHASES_CLEARING','RECEIVED_'],['OPENING_EQUITY','EQUITY_']]){
        ok(await http('POST','/accounts/financial',{kind,code:prefix+supplierId,name:kind.replaceAll('_',' '),...(kind==='SUPPLIER_PAYABLE'?{entityId:supplierId}:{})},user));
      }
      ok(await http('POST',base+'/cutover',enrollment,user));
      assert.equal(await FinancialAccount.countDocuments({shopId}),accountCount+3);
      assert.equal(await SupplierCutover.countDocuments({shopId,supplierId}),1);
      assert.equal(ok(await http('GET',base+'/balance',undefined,user)).balanceMinor,0);
      const first=ok(await http('POST','/purchases/'+po._id+'/receipts',receive,user));
      assert.equal(first.purchaseOrder.status,'PARTIALLY_RECEIVED');assert.equal(first.purchaseOrder.items[0].receivedQuantity,5);
      assert.equal((await Product.findById(p._id)).stockQuantity,5);assert.equal(ok(await http('GET',base+'/balance',undefined,user)).balanceMinor,1500000);
      assert.equal(ok(await http('POST','/purchases/'+po._id+'/receipts',receive,user)).replayed,true);
      assert.equal(ok(await http('POST',base+'/cutover',enrollment,user)).replayed,true);
      const remaining={...receive,requestKey:'fresh-coils-last',expectedRevision:first.purchaseOrder.revision};
      const responses=await Promise.all([http('POST','/purchases/'+po._id+'/receipts',remaining,user),http('POST','/purchases/'+po._id+'/receipts',remaining,user)]);
      assert.ok(responses.some(r=>r.status===200));assert.ok(responses.every(r=>[200,409].includes(r.status)));
      assert.equal(ok(await http('POST','/purchases/'+po._id+'/receipts',remaining,user)).purchaseOrder.status,'RECEIVED');
      assert.equal((await Product.findById(p._id)).stockQuantity,10);assert.equal(ok(await http('GET',base+'/balance',undefined,user)).balanceMinor,3000000);
      assert.equal(await GoodsReceipt.countDocuments({shopId}),2);assert.equal(await mongoose.models.StockLog.countDocuments({shopId}),2);
      assert.equal(await BusinessTransaction.countDocuments({shopId,'source.kind':'PURCHASE_RECEIPT'}),2);
      const cash=await FinancialAccount.findOne({shopId,kind:'CASH'});assert.equal(ok(await http('GET','/accounts/financial/'+cash._id,undefined,user)).balanceMinor,0);
      assert.equal(ok(await http('GET',base+'/reconciliation',undefined,user)).authoritative,true);
      assert.equal((await http('POST',base+'/cutover',enrollment,a.owner)).status,404);
    });
    await t.test('fresh active shop credit POS requires a body key, atomically posts 5000 cash/3000 debt and deduplicates retries',async()=>{
      const user=await User.findOne({username:'zeroshopowner'}),shopId=user.shopId;
      const product=await Product.findOne({shopId,name:'3/29 Black Coil'}),cash=await FinancialAccount.findOne({shopId,kind:'CASH'});
      await Product.updateOne({_id:product._id},{$set:{retailPrice:4000}});
      const customer=await Customer.create({shopId,name:'First buyer',phoneNo:'03001234567'});
      const body={items:[{productId:String(product._id),quantity:2}],saleType:'RETAIL',paidAmount:5000,creditAmount:0,customerId:String(customer._id),receiptAccountId:String(cash._id)};
      for(const requestKey of [undefined,'bad',42]){
        const result=await http('POST','/orders/create-order',{...body,...(requestKey===undefined?{}:{requestKey})},user);
        assert.equal(result.status,400);assert.match(result.body.message,/valid request key/);
      }
      assert.equal((await Product.findById(product._id)).stockQuantity,10);assert.equal((await Customer.findById(customer._id)).remainingMoney,0);
      assert.equal(await Order.countDocuments({shopId}),0);assert.equal(await InvoiceAdjustment.countDocuments({shopId}),0);
      const request={...body,requestKey:'fresh-credit-pos-first'};
      const results=await Promise.all([http('POST','/orders/create-order',request,user),http('POST','/orders/create-order',request,user)]);
      assert.ok(results.some(r=>[200,201].includes(r.status)));assert.ok(results.every(r=>[200,201,409].includes(r.status)));
      const invoice=ok(await http('POST','/orders/create-order',request,user));
      assert.equal(invoice.totalPrice,8000);assert.equal(invoice.paidAmount,5000);assert.equal(invoice.amountDue,3000);
      assert.equal((await Product.findById(product._id)).stockQuantity,8);assert.equal((await Customer.findById(customer._id)).remainingMoney,3000);
      assert.equal(ok(await http('GET','/accounts/financial/'+cash._id,undefined,user)).balanceMinor,500000);
      assert.equal(await Order.countDocuments({shopId}),1);assert.equal(await InvoiceAdjustment.countDocuments({shopId,kind:'SALE'}),1);
      const {CustomerLedger}=await import('../dist/models/customerLedger.model.js');
      assert.equal(await CustomerLedger.countDocuments({shopId,referenceId:invoice._id}),1);
      const before=await Product.findById(product._id);
      assert.equal((await http('POST','/orders/create-order',{...request,requestKey:'wrong-account-credit-pos',receiptAccountId:String(bank._id)},user)).status,404);
      assert.equal((await Product.findById(product._id)).stockQuantity,before.stockQuantity);assert.equal(await Order.countDocuments({shopId}),1);
      assert.equal((await Customer.findById(customer._id)).remainingMoney,3000);
      const cashier=await User.create({shopId,username:'freshposcashier',email:'freshposcashier@local.invalid',password:'testing123',role:'CASHIER'});
      const full={items:[{productId:String(product._id),quantity:1}],saleType:'RETAIL',paidAmount:4000,requestKey:'fresh-cash-pos-next',receiptAccountId:String(cash._id)};
      const cashSale=ok(await http('POST','/orders/create-order',full,cashier));assert.equal(cashSale.amountDue,0);
      assert.equal(ok(await http('POST','/orders/create-order',full,cashier))._id,cashSale._id);
      assert.equal((await Product.findById(product._id)).stockQuantity,7);assert.equal((await Customer.findById(customer._id)).remainingMoney,3000);
      assert.equal(ok(await http('GET','/accounts/financial/'+cash._id,undefined,user)).balanceMinor,900000);
    });
    await t.test('Amir Khata partial/full collection preserves 7600 invoice, posts cash and debt once, with no stock or revenue change',async()=>{
      const fresh=await fixture('amircollectionowner','03888888888'),user=fresh.owner,shopId=fresh.shop._id;
      ok(await http('POST',root+'/prepare',{expectedRevision:0,requestKey:'amir-prepare',reason:'Fresh isolated shop',strategy:'CLEAN_START',confirmation:'PREPARE ACCOUNTING'},user));
      const till=ok(await http('POST','/accounts/financial',{kind:'CASH',code:'MAIN-CASH',name:'Main Cash'},user));
      let draft=ok(await http('PUT','/accounts/existing-setup',{expectedRevision:0,input:{cutoffAt:new Date().toISOString(),reason:'Counted actual opening cash',cash:[{accountId:till._id,amountMinor:1000000}],suppliers:[],expectedNetAssetsMinor:1000000,acknowledgeLegacyCustomerBalances:true,acknowledgeUnallocatedEquity:true}},user));
      draft=ok(await http('POST','/accounts/existing-setup/preview',{expectedRevision:draft.setup.revision},user));
      ok(await http('POST','/accounts/existing-setup/confirm',{expectedRevision:draft.expectedRevision,previewToken:draft.previewToken,requestKey:'amir-setup-confirm',confirmation:'CONFIRM EXISTING BUSINESS SETUP'},user));
      const activation=ok(await http('POST',root+'/preview',{},user));assert.equal(activation.ready,true);
      ok(await http('POST',root+'/confirm',{expectedRevision:activation.expectedRevision,previewToken:activation.previewToken,expiresAt:activation.expiresAt,requestKey:'amir-activate',reason:'Ready for trading',confirmation:'ACTIVATE ACCOUNTING'},user));
      const p=await Product.create({shopId,name:'Coil',slug:'coil',brand:'Eagle',category:new mongoose.Types.ObjectId(),unit:'coil',stockQuantity:10,costPrice:3000,retailPrice:4000});
      const buyer=await Customer.create({shopId,name:'Amir',phoneNo:'03001234567'});
      const invoice=ok(await http('POST','/orders/create-order',{items:[{productId:String(p._id),quantity:2}],saleType:'RETAIL',discountType:'FIXED',discountValue:400,paidAmount:5000,customerId:String(buyer._id),receiptAccountId:till._id,requestKey:'amir-initial-sale'},user));
      assert.equal(invoice.totalPrice,7600);assert.equal(invoice.amountDue,2600);
      const cashBalance=async()=>ok(await http('GET','/accounts/financial/'+till._id,undefined,user)).balanceMinor;
      assert.equal(await cashBalance(),1500000);
      const list=ok(await http('GET','/orders/?customerId='+buyer._id,undefined,user));assert.equal(list.orders.length,1);assert.equal(list.orders[0]._id,invoice._id);
      assert.equal((await http('GET','/orders/?customerId='+buyer._id,undefined,a.owner)).status,404);
      assert.equal((await http('GET','/orders/?customerId=bad',undefined,user)).status,400);
      const endpoint='/orders/'+invoice._id+'/payments';
      const payment={expectedRevision:0,requestKey:'amir-partial-collection',reason:'Amir paid cash',cashReceivedAmount:1000,receiptAccountId:till._id};
      assert.equal((await http('POST',endpoint+'/preview',payment,a.owner)).status,404);
      assert.equal((await http('POST',endpoint+'/preview',payment,cashier)).status,403);
      const over=ok(await http('POST',endpoint+'/preview',{...payment,cashReceivedAmount:2601},user));assert.equal(over.canSubmit,false);
      const invalid=await http('POST',endpoint,{...payment,receiptAccountId:cash._id,confirmationToken:'bad'},user);assert.ok(invalid.status>=400);
      assert.equal((await Customer.findById(buyer._id)).remainingMoney,2600);assert.equal(await cashBalance(),1500000);
      const preview=ok(await http('POST',endpoint+'/preview',payment,user));assert.equal(preview.canSubmit,true);
      const request={...payment,confirmationToken:preview.confirmationToken};
      const results=await Promise.all([http('POST',endpoint,request,user),http('POST',endpoint,request,user)]);
      assert.ok(results.some(r=>r.status===200));assert.ok(results.every(r=>[200,409].includes(r.status)));
      ok(await http('POST',endpoint,request,user));assert.equal(await cashBalance(),1600000);assert.equal((await Customer.findById(buyer._id)).remainingMoney,1600);
      const full={...payment,requestKey:'amir-full-collection',expectedRevision:1,cashReceivedAmount:1600};
      const fullPreview=ok(await http('POST',endpoint+'/preview',full,user));ok(await http('POST',endpoint,{...full,confirmationToken:fullPreview.confirmationToken},user));
      const final=await Order.findById(invoice._id);assert.equal(final.paidAmount,7600);assert.equal(final.amountDue,0);assert.equal(final.totalPrice,7600);assert.equal(final.discountAmount,400);
      assert.equal((await Customer.findById(buyer._id)).remainingMoney,0);assert.equal(await cashBalance(),1760000);
      assert.equal((await Product.findById(p._id)).stockQuantity,8);assert.equal(await mongoose.models.StockLog.countDocuments({shopId}),1);assert.equal(await Order.countDocuments({shopId}),1);
      const events=await InvoiceAdjustment.find({shopId,kind:'PAYMENT'});assert.equal(events.length,2);assert.ok(events.every(e=>e.financial.salesDeltaMinor===0&&e.movements.length===0));
      const journals=await BusinessTransaction.find({shopId,'source.kind':'INVOICE_RECEIPT','source.referenceId':{$in:events.map(e=>e._id)}});
      assert.equal(journals.length,2);
      for(const event of events){const journal=journals.find(j=>String(j.source.referenceId)===String(event._id));assert.equal(journal.postings.find(p=>String(p.accountId)===String(till._id)).debitMinor,event.financial.cashReceivedMinor);}
      const register=ok(await http('GET','/accounts/transactions?sourceId='+invoice._id,undefined,user));assert.equal(register.pagination.recordCount,3);
      assert.equal(await mongoose.models.CustomerLedger.countDocuments({shopId,description:'PAYMENT'}),2);
      assert.equal((await http('GET','/orders/'+invoice._id,undefined,user)).body.data.eligibility.paymentEligible,false);
    });
    await t.test('ACTIVE quotation conversion: 2 coils/8000 cash, exact replay, rollback and partial CASHIER payment',async()=>{
      const user=await User.findOne({username:'zeroshopowner'}),shopId=user.shopId;
      const till=await FinancialAccount.findOne({shopId,kind:'CASH'}),cashier=await User.findOne({shopId,role:'CASHIER'});
      const p=await Product.create({shopId,name:'Quotation coil',slug:'quotation-coil',brand:'Eagle',category:new mongoose.Types.ObjectId(),unit:'coil',stockQuantity:10,costPrice:3000,retailPrice:4000});
      const beforeCash=ok(await http('GET','/accounts/financial/'+till._id,undefined,user)).balanceMinor;
      const beforeInvoices=await Order.countDocuments({shopId,type:'INVOICE'});
      const quotation=ok(await http('POST','/orders/quotation',{items:[{productId:String(p._id),quantity:2}],saleType:'RETAIL'},user)).quotation;
      const path='/orders/'+quotation._id,body={paidAmount:8000,receiptAccountId:String(till._id),requestKey:'4a47c129-b8bd-497c-8945-2ae4d3a19462'};
      assert.equal((await http('PATCH',path,{paidAmount:8000},user)).status,400);
      assert.equal((await http('PATCH',path,{...body,receiptAccountId:String(bank._id)},user)).status,404);
      assert.equal((await Product.findById(p._id)).stockQuantity,10);assert.equal(await Order.countDocuments({shopId,type:'INVOICE'}),beforeInvoices);
      assert.equal((await Order.findById(quotation._id)).status,'DRAFT');assert.equal(ok(await http('GET','/accounts/financial/'+till._id,undefined,user)).balanceMinor,beforeCash);
      const results=await Promise.all([http('PATCH',path,body,user),http('PATCH',path,body,user)]);
      assert.ok(results.some(r=>[200,201].includes(r.status)));assert.ok(results.every(r=>[200,201,409].includes(r.status)));
      const invoice=ok(await http('PATCH',path,body,user)).createOrder;
      assert.equal(invoice.totalPrice,8000);assert.equal(invoice.paidAmount,8000);assert.equal(invoice.amountDue,0);
      assert.equal((await Product.findById(p._id)).stockQuantity,8);assert.equal(await Order.countDocuments({shopId,type:'INVOICE'}),beforeInvoices+1);
      const event=await InvoiceAdjustment.findOne({shopId,sourceQuotationId:quotation._id,kind:'SALE'});
      assert.equal(String(event.orderId),invoice._id);assert.equal(await InvoiceAdjustment.countDocuments({shopId,sourceQuotationId:quotation._id}),1);
      assert.equal(await BusinessTransaction.countDocuments({shopId,'source.kind':'INVOICE_RECEIPT','source.referenceId':event._id}),1);
      assert.equal(await mongoose.models.StockLog.countDocuments({shopId,referenceId:invoice._id}),1);
      assert.equal(ok(await http('GET','/accounts/financial/'+till._id,undefined,user)).balanceMinor,beforeCash+800000);
      assert.equal((await http('PATCH',path,{...body,requestKey:'another-conversion-key'},user)).status,409);
      assert.equal((await http('PATCH',path,body,a.owner)).status,404);
      const buyer=await Customer.create({shopId,name:'Quotation buyer',phoneNo:'03009998887'});
      const partial=ok(await http('POST','/orders/quotation',{items:[{productId:String(p._id),quantity:1}],saleType:'RETAIL'},cashier)).quotation;
      const request={paidAmount:1000,customerId:String(buyer._id),receiptAccountId:String(till._id),requestKey:'partial-quotation-cashier'};
      const converted=ok(await http('PATCH','/orders/'+partial._id,request,cashier)).createOrder;
      assert.equal(converted.amountDue,3000);assert.equal(converted.paidAmount,1000);assert.equal((await Customer.findById(buyer._id)).remainingMoney,3000);
      assert.equal(ok(await http('PATCH','/orders/'+partial._id,request,cashier)).createOrder._id,converted._id);
      assert.equal((await Product.findById(p._id)).stockQuantity,7);assert.equal(ok(await http('GET','/accounts/financial/'+till._id,undefined,user)).balanceMinor,beforeCash+900000);
      const priced=await Product.create({shopId,name:'Agreed-price cable',slug:'agreed-price-cable',brand:'Test',category:new mongoose.Types.ObjectId(),unit:'coil',costPrice:2500,retailPrice:4000,wholesalePrice:3500,stockQuantity:30});
      for(const [index,actor,rate,discount]of [[0,user,4500,100],[1,cashier,3900,200]]){
        const body={items:[{productId:String(priced._id),quantity:2,unitPrice:rate,itemDiscount:discount}],saleType:'RETAIL',discountType:'PERCENTAGE',discountValue:10,paidAmount:1000,customerId:String(buyer._id),receiptAccountId:String(till._id),requestKey:'custom-price-'+index};
        const before=ok(await http('GET','/accounts/financial/'+till._id,undefined,user)).balanceMinor;
        const sale=ok(await http('POST','/orders/create-order',body,actor));
        assert.equal(sale.totalPrice,(rate-discount)*2*.9);assert.equal(sale.amountDue,sale.totalPrice-1000);
        assert.equal(sale.items[0].sellingPrice,rate);assert.equal(sale.items[0].itemDiscount,discount);assert.equal(sale.items[0].unitPrice,rate-discount);
        assert.equal(Object.hasOwn(sale.items[0],'costPrice'),false);
        assert.equal(ok(await http('POST','/orders/create-order',body,actor))._id,sale._id);
        assert.equal(ok(await http('GET','/accounts/financial/'+till._id,undefined,user)).balanceMinor,before+100000);
      }
      for(const actor of [user,cashier]){
        const sale=ok(await http('POST','/orders/create-order',{items:[{productId:String(priced._id),quantity:1}],saleType:'WHOLESALE',paidAmount:3500,receiptAccountId:String(till._id),requestKey:'wholesale-'+actor._id},actor));assert.equal(sale.items[0].unitPrice,3500);
      }
      const badStock=(await Product.findById(priced._id)).stockQuantity;
      for(const [index,item]of [{unitPrice:-1},{unitPrice:1.001},{unitPrice:100,itemDiscount:101},{unitPrice:100,itemDiscount:-1},{unitPrice:null},{unitPrice:100,itemDiscount:'5'},{quantity:1000}].entries()){
        const bad=await http('POST','/orders/create-order',{items:[{productId:String(priced._id),quantity:1,...item}],saleType:'RETAIL',paidAmount:0,receiptAccountId:String(till._id),requestKey:'invalid-rate-'+index},cashier);assert.ok(index===6?bad.status===409:[400,404].includes(bad.status),JSON.stringify(bad));assert.equal((await Product.findById(priced._id)).stockQuantity,badStock);
      }
      assert.equal((await Product.findById(priced._id)).retailPrice,4000);assert.equal((await Product.findById(priced._id)).costPrice,2500);
      const quoted=ok(await http('POST','/orders/quotation',{items:[{productId:String(priced._id),quantity:2,unitPrice:3800,itemDiscount:300}],saleType:'RETAIL',discountType:'FIXED',discountValue:100},cashier)).quotation;
      assert.equal(quoted.totalPrice,6900);await Product.updateOne({_id:priced._id},{$set:{retailPrice:9999,wholesalePrice:8888}});
      const agreed=ok(await http('PATCH','/orders/'+quoted._id,{paidAmount:6900,receiptAccountId:String(till._id),requestKey:'agreed-quotation-conversion'},cashier)).createOrder;
      assert.equal(agreed.totalPrice,6900);assert.equal(agreed.items[0].unitPrice,3500);assert.equal(agreed.items[0].sellingPrice,3800);assert.equal(agreed.items[0].itemDiscount,300);
      assert.equal((await Order.findById(agreed._id)).items[0].unitPrice,3500);
      assert.equal((await Product.findById(priced._id)).stockQuantity,badStock-2);

    });
  }finally{
    if(server)await new Promise(r=>server.close(r));await mongoose.disconnect();mongo.kill();
    await new Promise(r=>mongo.exitCode!==null?r():mongo.once('exit',r));await fs.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:150});
  }
});
