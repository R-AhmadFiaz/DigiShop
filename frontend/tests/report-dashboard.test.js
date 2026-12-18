import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';

const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'});
try{
  const {cashBankTotal,ReportOverview,ReportContent,ReportNotes,reportCategories}=await server.ssrLoadModule('/src/pages/owner/FinancialReports.jsx');
  const {default:PurchaseStatus}=await server.ssrLoadModule('/src/components/PurchaseStatus.jsx');
  const {DashboardSummary}=await server.ssrLoadModule('/src/pages/owner/Dashboard.jsx');
  const render=(component,props)=>renderToStaticMarkup(createElement(MemoryRouter,null,createElement(component,props)));
  const d={asOf:'2026-10-18T10:00:00Z',coverage:'Posted events only. Unposted history excluded.',
    sales:{status:'RECORDED',originalGrossMinor:100000,originalDiscountsMinor:10000,additionsMinor:20000,returnsMinor:30000,discountChangesMinor:5000,revenueMinor:75000,coverageMessage:'Old demo sales excluded.',financialStartAt:'2026-10-01T00:00:00Z',excludedUntimedCancellations:2},
    expenses:{status:'POSTED',spentMinor:10000,reversedMinor:2000,netMinor:8000,categories:[{name:'Electricity',totalMinor:8000}]},
    cashBank:{status:'POSTED',entries:[{id:'cash',name:'Main Cash',status:'POSTED',currentBalanceMinor:12345,rangeAvailable:false,openingMinor:null,closingMinor:null,netMovementMinor:null,message:'Before confirmed coverage.',transactions:[]},{id:'bank',name:'Bank',status:'POSTED',currentBalanceMinor:23456,rangeAvailable:true,openingMinor:20000,closingMinor:23456,netMovementMinor:3456,transactions:[]}]},
    customers:{status:'PROVISIONAL',debtMinor:6000,storeCreditMinor:2000,entries:[{id:'customer',name:'Amir',debtMinor:6000,storeCreditMinor:2000,reconciled:false}]},
    suppliers:{status:'INCOMPLETE',totalMinor:null,creditMinor:null,entries:[{id:'supplier',name:'Eagle',status:'UNAVAILABLE',balanceMinor:null,creditMinor:null,message:'Opening not confirmed.'}]},
    capital:{status:'POSTED',contributionsMinor:40000,withdrawalsMinor:10000,balanceMinor:30000,entries:[{name:'Owner',contributionsMinor:40000,withdrawalsMinor:10000,balanceMinor:30000}]},
    inventory:{status:'PROVISIONAL',referenceValueMinor:150000,message:'Valuation uses current perpetual weighted-average cost.',entries:[{name:'Long copper coil product',quantity:5,unit:'coil',referenceValueMinor:150000}]},
    assets:{status:'UNAVAILABLE',message:'Current asset evidence is incomplete.'},
    profit:{status:'UNAVAILABLE',message:'Cost at sale unavailable.',evidence:{invoicesInRange:3,receiptCostRecordsInRange:2,quantityOnlyStockRecordsInRange:4}},opening:{cutoffAt:'2026-10-01T00:00:00Z'}};
  await test('combined cash total requires every authoritative minor-unit amount; zero and overflow are explicit',()=>{
    assert.equal(cashBankTotal(d.cashBank),35801);
    assert.equal(cashBankTotal({...d.cashBank,status:'PROVISIONAL'}),null);
    assert.equal(cashBankTotal({status:'POSTED',entries:[{status:'PROVISIONAL',currentBalanceMinor:100}]}),null);
    assert.equal(cashBankTotal({status:'POSTED',entries:[]}),0);
    for(const value of [null,{status:'UNAVAILABLE',entries:[]},{status:'INCOMPLETE',entries:[]},{status:'POSTED',entries:[{status:'UNAVAILABLE',currentBalanceMinor:10}]},{status:'POSTED',entries:[{currentBalanceMinor:null}]},{status:'POSTED',entries:[{currentBalanceMinor:1.5}]},{status:'POSTED',entries:[{currentBalanceMinor:Number.MAX_SAFE_INTEGER},{currentBalanceMinor:1}]}])assert.equal(cashBankTotal(value),null);
  });
  await test('overview separates selected flows from current balances and keeps coverage warnings visible',()=>{
    const html=render(ReportOverview,{d,range:{from:'2026-10-01T00:00:00Z',to:'2026-10-19T00:00:00Z'}});
    for(const text of ['Net Sales','Operating Expenses','Current balances','PKR 358.01','Customers Owe Us','We Owe Suppliers','Partner Capital','Inventory Value','Provisional','Only sales after','Older cancellations','Profit &amp; Loss unavailable'])assert.ok(html.includes(text),text);
    assert.ok(!html.includes('Main Cash'),'Individual account details belong in the Cash & Bank report');
    assert.ok(html.indexOf('Selected dates')<html.indexOf('Current balances'));
  });
  await test('each selection renders exactly one report and only its records',()=>{
    const labels=['Sales report','Expense report','Cash &amp; Bank report','Customer report','Supplier report','Capital report','Inventory report'];
    for(let i=0;i<reportCategories.length;i++){
      const html=render(ReportContent,{d,selected:reportCategories[i],onCustomer:()=>{}});
      assert.equal((html.match(/class="report-content"/g)||[]).length,1);
      assert.ok(html.includes('aria-label="'+labels[i]+'"'));
      for(let j=0;j<labels.length;j++)if(j!==i)assert.ok(!html.includes('aria-label="'+labels[j]+'"'));
    }
  });
  await test('details preserve reversal totals, unavailable range balances, separate debt/credit and familiar Withdrawal label',()=>{
    const cash=render(ReportContent,{d,selected:'Cash & Bank'});
    assert.ok(cash.includes('Unavailable'));assert.ok(cash.includes('account=bank'));assert.ok(cash.includes('PKR 234.56'));
    const expense=render(ReportContent,{d,selected:'Expenses'});assert.ok(expense.includes('Reversed: PKR 20.00'));assert.ok(expense.includes('PKR 80.00'));
    const customer=render(ReportContent,{d,selected:'Customers'});assert.ok(customer.includes('Customer Khata'));assert.ok(customer.includes('Needs review'));
    const supplier=render(ReportContent,{d,selected:'Suppliers'});assert.ok(supplier.includes('/owner/accounts/suppliers/supplier'));assert.ok(supplier.includes('Unavailable'));
    const capital=render(ReportContent,{d,selected:'Capital'});assert.ok(capital.includes('Withdrawal'));assert.ok(!capital.includes('Money taken out'));
  });
  await test('unavailable report never shows a fabricated empty or zero table',()=>{
    const html=render(ReportContent,{d:{...d,expenses:{status:'UNAVAILABLE',message:'Prepare accounting.'}},selected:'Expenses'});
    assert.ok(html.includes('Prepare accounting.'));assert.ok(!html.includes('<table'));assert.ok(!html.includes('PKR 0.00'));
  });
  await test('dashboard has exactly four linked live summaries and no account or investor histories',()=>{
    const range={from:'2026-10-01T00:00:00Z',to:'2026-10-19T00:00:00Z'};
    const html=render(DashboardSummary,{result:{data:d,loading:false,error:''},range});
    assert.equal((html.match(/class="dashboard-summary-card"/g)||[]).length,4);
    for(const value of ['PKR 358.01','PKR 300.00','PKR 750.00','PKR 80.00','/owner/accounts/cash-bank','/owner/partners','/owner/reports','/owner/expenses','Current balance','This month','2026-10-01 to 2026-10-18','Only sales after','Older cancellations'])assert.ok(html.includes(value),value);
    for(const value of ['<table','Main Cash','Electricity','Contributions','Profit'])assert.ok(!html.includes(value),value);
  });
  await test('dashboard distinguishes loading, failed or unprepared balances from a real zero',()=>{
    const range={from:'2026-10-01T00:00:00Z',to:'2026-10-19T00:00:00Z'};
    assert.equal((render(DashboardSummary,{result:{loading:true,data:null},range}).match(/Loading…/g)||[]).length,4);
    const failed=render(DashboardSummary,{result:{loading:false,data:null,error:'Report unavailable'},range});
    assert.ok(failed.includes('Report unavailable'));assert.equal((failed.match(/>Unavailable</g)||[]).length,4);assert.ok(!failed.includes('PKR 0.00'));
    const unavailable=render(DashboardSummary,{result:{loading:false,data:{...d,capital:{status:'UNAVAILABLE',balanceMinor:30000}}},range});
    assert.ok(!unavailable.includes('PKR 300.00'));
    const zero=render(DashboardSummary,{result:{loading:false,data:{...d,capital:{status:'POSTED',balanceMinor:0}}},range});assert.ok(zero.includes('PKR 0.00'));
  });
  await test('capital shows only registered investors with supplied corrected totals; never adds the viewer',()=>{
    const capital={status:'POSTED',contributionsMinor:50000,withdrawalsMinor:10000,balanceMinor:40000,entries:[{id:'one',name:'Ahmed Investor',contributionsMinor:30000,withdrawalsMinor:10000,balanceMinor:20000},{id:'two',name:'Ali Investor',contributionsMinor:20000,withdrawalsMinor:0,balanceMinor:20000}]};
    const html=render(ReportContent,{d:{...d,capital},selected:'Capital'});
    for(const text of ['Registered investor','Contributions','Withdrawal','Net capital','Ahmed Investor','Ali Investor','PKR 300.00','PKR 100.00','PKR 200.00','Manage investors','/owner/partners','recorded corrections'])assert.ok(html.includes(text),text);
    assert.ok(!html.includes('>Owner<'));
    const empty=render(ReportContent,{d:{...d,capital:{...capital,entries:[]}},selected:'Capital'});assert.ok(empty.includes('No records.'));assert.ok(!empty.includes('Ahmed Investor'));assert.ok(!empty.includes('>Owner<'));
  });
  await test('one Report Notes section retains cutoffs, exclusions, statement limits and profit evidence',()=>{
    const html=render(ReportNotes,{d});
    for(const text of ['Report Notes','Old demo sales excluded.','Before confirmed coverage.','Opening not confirmed.','Valuation uses current perpetual weighted-average cost.','Cost at sale unavailable.','not used as historical sale costs','/owner/existing-setup','UTC day boundaries','Quantity-only stock records: 4'])assert.ok(html.includes(text),text);
  });
  await test('one-screen reports: quick ranges, two overview cards and notes as a closable side panel',async()=>{
    const {quickRange}=await server.ssrLoadModule('/src/pages/owner/FinancialReports.jsx');
    assert.deepEqual(quickRange('today','2026-11-12'),['2026-11-12','2026-11-12']);
    assert.deepEqual(quickRange('month','2026-11-12'),['2026-11-01','2026-11-12']);
    assert.deepEqual(quickRange('last','2026-11-12'),['2026-10-01','2026-10-31']);
    assert.deepEqual(quickRange('last','2026-01-15'),['2025-12-01','2025-12-31']);
    assert.deepEqual(quickRange('last','2028-03-31'),['2028-02-01','2028-02-29']);
    const overview=render(ReportOverview,{d,range:{from:'2026-10-01T00:00:00Z',to:'2026-10-19T00:00:00Z'},onNotes:()=>{}});
    assert.equal((overview.match(/class="panel report-card"/g)||[]).length,2);
    assert.equal((overview.match(/class="report-metric report-balance"/g)||[]).length,6);
    assert.match(overview,/Inventory Value<\/dt><dd>PKR 1,500.00<\/dd>/);
    assert.match(overview,/class="report-amber-note">Only sales after/);
    assert.match(overview,/<button type="button" class="btn btn-link" aria-controls="report-notes">View limitations<\/button>/);
    const notes=render(ReportNotes,{d,onClose:()=>{}});
    assert.match(notes,/^<aside class="report-notes report-notes-panel" id="report-notes"/);assert.ok(notes.includes('>Close</button>'));
    assert.ok(!render(ReportNotes,{d}).includes('>Close</button>'));
  });
  await test('all actual purchase states get prominent badges without changing state values',()=>{
    for(const [status,label,tone] of [['DRAFT','Pending · Draft','warning'],['CONFIRMED','Pending · Confirmed','warning'],['PARTIALLY_RECEIVED','Partially Received','primary'],['RECEIVED','Received','success'],['CANCELLED','Cancelled','danger']]){
      const html=render(PurchaseStatus,{status});assert.ok(html.includes(label));assert.ok(html.includes('text-bg-'+tone));assert.ok(html.includes('purchase-status'));
    }
    assert.ok(render(PurchaseStatus,{status:'LEGACY'}).includes('LEGACY'));
  });
}finally{await server.close();}
