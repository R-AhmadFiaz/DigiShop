import {posNavigationChecks} from './pos-navigation-browser.js';
// Reuse the backend browser scenarios. Only imports and optional frontend checks need adapting.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {screenshotChecks} from './layout-screenshots.js';
import {purchaseChecks} from './purchase-browser-checks.js';
import {reportChecks} from './report-browser-checks.js';
import {unifiedPOSChecks} from './unified-pos-browser.js';
import {keyboardSalesChecks} from './keyboard-sales-browser.js';
import {mobileChecks} from './mobile-browser-checks.js';
import {supplierSearchChecks} from './supplier-search-browser.js';
import {unitAcceptanceChecks} from './unit-acceptance-browser.js';

const backend=path.resolve('../backend');
const invoiceSuite=process.argv.includes('--invoices');
let source=await fs.readFile(path.join(backend,'tests',invoiceSuite?'invoice-browser.integration.mjs':'supplier-browser.integration.mjs'),'utf8');
source=source.replaceAll(/(['"])\.\.\/dist\/([^'"]+)\1/g,(_,quote,file)=>quote+pathToFileURL(path.join(backend,'dist',file)).href+quote)
  .replaceAll("'./mongod-binary.mjs'",JSON.stringify(pathToFileURL(path.join(backend,'tests/mongod-binary.mjs')).href))
  .replaceAll("'mongoose'",JSON.stringify(pathToFileURL(path.join(backend,'node_modules/mongoose/index.js')).href))
  .replaceAll("'jsonwebtoken'",JSON.stringify(pathToFileURL(path.join(backend,'node_modules/jsonwebtoken/index.js')).href));
const checks=`
  await navigation('/owner/accounts/transactions?account='+ap._id);
  const authoritativeStatement=ok(await get('/accounts/financial/'+ap._id+'/history?limit=20'));
  for(const event of authoritativeStatement.transactions){
    const selector='tr[data-record-id="'+event.eventId+'"]';await wait('!!document.querySelector('+JSON.stringify(selector)+')');
    const cells=await evaluate('[...document.querySelector('+JSON.stringify(selector)+').cells].map(c=>c.innerText)');
    const delta=event.accountPosting.balanceDeltaMinor;
    const format=n=>'PKR '+(n/100).toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2});
    assert.equal(cells[3],delta>0?format(delta):'—');assert.equal(cells[4],delta<0?format(-delta):'—');assert.equal(cells[5],format(event.runningBalanceMinor));
  }
  const firstStatementRow='tr[data-record-id="'+authoritativeStatement.transactions[0].eventId+'"]';
  await evaluate('(()=>{const r=document.querySelector('+JSON.stringify(firstStatementRow)+');r.focus();r.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));})()');
  await wait('!!document.querySelector("dialog[open]")');await click('Close');
  await navigation('/owner/purchases/'+postedPo._id);
  const deliverySelector='[aria-label="Purchase activity register"] tr[data-record-id]';
  await wait('!!document.querySelector('+JSON.stringify(deliverySelector)+')');
  const beforeRegisterDetails=await snapshot();
  await evaluate('document.querySelector('+JSON.stringify(deliverySelector)+').click()');
  await wait('!!document.querySelector(".record-detail")');
  assert.ok(await evaluate('document.querySelector(".record-detail").innerText.includes("Recorded by")'));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:740,deviceScaleFactor:1,mobile:true});
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Register scroll stays inside the page');
  assert.ok(await evaluate('getComputedStyle(document.querySelector(".record-register")).overflowX==="auto"'),'Record tables retain horizontal scroll');
  assert.deepEqual(await snapshot(),beforeRegisterDetails,'Opening record details performs no financial writes');
  pass('Khata register directions/running balances equal authoritative postings, keyboard details work, mobile horizontal scroll and read-only expansion');
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await navigation('/owner/products');
  await wait('!!document.querySelector(".table tbody td")');
  assert.equal(await evaluate('getComputedStyle(document.body).fontSize'),'16px');
  assert.ok(await evaluate('document.querySelector(".sidebar").getBoundingClientRect().width>innerWidth-40'),'Desktop navigation spans the page');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".table")).fontSize'),'14.5px');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".table td")).paddingTop'),'7px');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".btn")).minHeight'),'36px');
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Desktop page fits');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".sidebar")).overflowY'),'visible');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:740,deviceScaleFactor:1,mobile:true});
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Mobile page has no horizontal overflow');
  assert.ok(await evaluate('[...document.querySelectorAll(".btn,.form-control,.form-select")].filter(e=>e.getClientRects().length).every(e=>e.getBoundingClientRect().height>=44)'),'Mobile controls retain 44px touch targets');
  await send('Emulation.setDeviceMetricsOverride',{width:820,height:900,deviceScaleFactor:1,mobile:false});
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Tablet page fits');
  await send('Emulation.setDeviceMetricsOverride',{width:640,height:400,deviceScaleFactor:1,mobile:false});
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'Narrow / zoom-equivalent viewport fits');
  await click('Add product');await wait('!!document.querySelector("dialog[open]")');
  assert.ok(await evaluate('document.querySelector("dialog").scrollHeight>document.querySelector("dialog").clientHeight'),'Long form scrolls in short viewport');
  await evaluate('document.querySelector("dialog").scrollTop=document.querySelector("dialog").scrollHeight');
  assert.ok(await evaluate('(()=>{const d=document.querySelector("dialog").getBoundingClientRect(),b=[...document.querySelectorAll("dialog button")].find(e=>e.textContent.trim()==="Save product").getBoundingClientRect();return b.bottom<=d.bottom&&b.top>=d.top;})()'),'Form action reachable at bottom');
  assert.ok(await evaluate('document.querySelector(".dialog-header").getBoundingClientRect().top>=document.querySelector("dialog").getBoundingClientRect().top'),'Dialog heading remains reachable');
  await click('Close');
  await send('Emulation.clearDeviceMetricsOverride');
  pass('Medium-density desktop text/tables/controls, scrollable sidebar, mobile touch targets, tablet/zoom-equivalent layout and long-dialog actions');
  await click('Sign out');await wait('!!document.querySelector("[name=identity]")');await click('Register your shop');
  for(const [name,value]of Object.entries({shopName:'Readability New Shop',contactNo:'03009998877',address:'Test Market',username:'readabilitynewowner',email:'readability@local.invalid',password:'local-test-password'}))await fill('[name='+name+']',value);
  await click('Create shop');await wait('location.pathname!=="/register"&&!document.querySelector("[name=shopName]")');
  safeDb();const registered=await User.findOne({username:'readabilitynewowner'}).lean();assert.ok(registered);assert.equal((await Shop.findById(registered.shopId)).name,'Readability New Shop');
  pass('Real registration keeps entered shop identity and existing blocked-state flow');
  await login(owner.username);
`;
source=source.replace('  const evidence={passed:',mobileChecks+'  const evidence={passed:');
source=source.replace('  const evidence={passed:',checks+'  const evidence={passed:');
if(process.argv.includes('--purchases')&&!invoiceSuite)source=source.replace('  const evidence={passed:',purchaseChecks+'  const evidence={passed:');
if(process.argv.includes('--reports')&&!invoiceSuite)source=source.replace('  const evidence={passed:',reportChecks+'  const evidence={passed:');
if(process.argv.includes('--supplier-search')&&!invoiceSuite)source=source.replace('  const evidence={passed:',supplierSearchChecks+'  const evidence={passed:');
if(process.argv.includes('--keyboard'))source=source.replace('  const evidence={passed:',keyboardSalesChecks+'  const evidence={passed:');
if(process.argv.includes('--navigation'))source=source.replace('  const evidence={passed:',posNavigationChecks+'  const evidence={passed:');
if(process.argv.includes('--unified'))source=source.replace('  const evidence={passed:',unifiedPOSChecks+'  const evidence={passed:');
if(process.argv.includes('--screenshots')&&!invoiceSuite)source=source.replace('  const evidence={passed:',screenshotChecks+'  const evidence={passed:');
if(process.argv.includes('--units')&&!invoiceSuite){
  if(process.argv.includes('--units-only')){
    source=source.replace("  pass('real cookie login, supplier creation UI and category/product creation APIs');","  pass('real cookie login, supplier creation UI and category/product creation APIs');\n"+unitAcceptanceChecks+"\n  throw Object.assign(new Error('unit acceptance complete'),{code:'DIGISHOP_UNITS_DONE'});");
    source=source.replace("}catch(error){console.error('SUPPLIER INTEGRATION FAILED:',error.stack);if(socket?.readyState===1)try{console.error('ACTUAL UI:',await evaluate('document.body.innerText'));}catch{}console.error('Browser errors:',errors);console.error('Passed:',passed);process.exitCode=1;}\nfinally{","}catch(error){if(error?.code==='DIGISHOP_UNITS_DONE'){console.log('UNIT ACCEPTANCE ONLY COMPLETE');}else{console.error('SUPPLIER INTEGRATION FAILED:',error.stack);if(socket?.readyState===1)try{console.error('ACTUAL UI:',await evaluate('document.body.innerText'));}catch{}console.error('Browser errors:',errors);console.error('Passed:',passed);process.exitCode=1;}}\nfinally{");
  }else source=source.replace('  const evidence={passed:',unitAcceptanceChecks+'  const evidence={passed:');
}
// Keep test evidence in the frontend repository too.
source=source.replaceAll("'tests/artifacts'",JSON.stringify(path.resolve('tests/artifacts')))
  .replaceAll("'tests/artifacts/supplier-phase5a-evidence.json'",JSON.stringify(path.resolve('tests/artifacts/readability-workflows.json')));
source=source.replace(/(['"])dialog(?!:not)/g,'$1dialog:not(.navigation-drawer)');
const target=path.resolve('node_modules/.cache/readability-'+process.pid+'-workflows.mjs');
await fs.mkdir(path.dirname(target),{recursive:true});
await fs.writeFile(target,source,{flag:'wx'});
try {
  process.exitCode=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[target],{cwd:backend,stdio:'inherit',windowsHide:true});
    child.once('error',reject);
    child.once('exit',code=>resolve(code??1));
  });
} finally {
  await fs.unlink(target);
}
