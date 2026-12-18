import { amount } from './invoice.js';

export const pkr = minor => Number.isSafeInteger(minor) ? 'PKR ' + (minor / 100).toLocaleString('en-PK', {minimumFractionDigits:2,maximumFractionDigits:2}) : 'Unavailable';
export const pakistanTime = value => value ? new Date(value).toLocaleString('en-PK', {timeZone:'Asia/Karachi',dateStyle:'medium',timeStyle:'short'}) : 'Unavailable';
const activityNames = {
  PURCHASE_RECEIVED:'Goods Received', PURCHASE_RETURN:'Goods Returned',
  RESTOCK:'Returned to Stock', 'Ordered Created':'Sold', 'Order Sold':'Sold from Quotation',
  'Order get cancelled':'Cancelled sale', Sale:'Sold', 'Quotation sale':'Sold from Quotation',
  SUPPLIER_PAYABLE:'We owe supplier', CUSTOMER_RECEIVABLE:'Customer owes us',
  STORE_CREDIT_LIABILITY:'Customer store credit', SUPPLIER_CREDIT:'Supplier owes us',
  OPENING_EQUITY:'Starting business value', PURCHASES_CLEARING:'Received-goods account',
  SETTLEMENT_CLEARING:'Invoice money account', OPENING:'Starting balance',
  SUPPLIER_OPENING:'Supplier starting balance', REVERSAL:'Correction',
  INVOICE_RECEIPT:'Money received on invoice', INVOICE_REFUND:'Invoice refund paid',
  PURCHASE_RECEIPT:'Goods received', SUPPLIER_PAYMENT:'Money paid to supplier',
  SUPPLIER_RETURN:'Goods returned to supplier', SUPPLIER_REFUND:'Refund received from supplier',
  SUPPLIER_CREDIT_APPLICATION:'Supplier credit used', SUPPLIER_REVERSAL:'Supplier correction',
  CAPITAL_CONTRIBUTION:'Money added to business', CAPITAL_WITHDRAWAL:'Money taken out',
  CAPITAL_REVERSAL:'Partner money corrected', EXPENSE_REVERSAL:'Expense corrected',
  CREDIT_REDEEMED:'Store credit used', CREDIT_RESTORED:'Store credit returned',
  CREDIT_ISSUED:'Store credit given', PARTNER_CAPITAL:'Partner business money',
};
export const activity = value => activityNames[value] || (value || 'Recorded activity').replaceAll('_',' ').toLowerCase().replace(/^./,s=>s.toUpperCase());
export const accountName = account => account.name?.trim().toUpperCase().replaceAll(' ','_') === account.kind ? activity(account.kind) : account.name;
export function minorAmount(value) { return Math.round(amount(value,'an amount') * 100); }
export function minorForQuantity(unitMinor, quantity) {
  const text=String(quantity);
  if(/[eE]/.test(text))throw new Error('Enter a quantity with at most six decimal places.');
  const [whole,fraction='']=text.split('.');
  if(fraction.length>6||!/^\d+$/.test(whole||'0')||fraction&&!/^\d+$/.test(fraction))throw new Error('Enter a quantity with at most six decimal places.');
  const micros=BigInt(whole||'0')*1_000_000n+BigInt((fraction+'000000').slice(0,6));
  const total=(BigInt(unitMinor)*micros+500_000n)/1_000_000n;
  if(total>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('Purchase value is too large.');
  return Number(total);
}
function baseMicros(quantity, unit, baseUnit, conversionRows=[]) {
  const text=String(quantity);if(/[eE]/.test(text))return null;
  const [whole,fraction='']=text.split('.');if(fraction.length>6||!/^\d+$/.test(whole||'0')||fraction&&!/^\d+$/.test(fraction))return null;
  const entered=BigInt(whole||'0')*1_000_000n+BigInt((fraction+'000000').slice(0,6));
  const row=String(unit||baseUnit).toLowerCase()===String(baseUnit).toLowerCase()?{baseNumerator:1,baseDenominator:1}:conversionRows.find(value=>String(value.unit).toLowerCase()===String(unit).toLowerCase());
  if(!row||!Number.isSafeInteger(row.baseNumerator)||!Number.isSafeInteger(row.baseDenominator)||row.baseNumerator<1||row.baseDenominator<1)return null;
  const result=(entered*BigInt(row.baseNumerator)+BigInt(Math.floor(row.baseDenominator/2)))/BigInt(row.baseDenominator);
  return result<=BigInt(Number.MAX_SAFE_INTEGER)?Number(result):null;
}
export function purchaseItems(rows) {
  if (!rows.length) throw new Error('Add at least one product.');
  return rows.map(row => {
    const quantity=Number(row.quantity);
    const converted=baseMicros(quantity,row.unit,row.unitBase??row.baseUnit??row.unit,row.purchaseUnits||[]);
    if (!Number.isFinite(quantity)||quantity<=0||converted===null||(!row.fractionalQuantity&&converted%1_000_000!==0)) throw new Error(row.fractionalQuantity?'Enter a positive quantity with at most six decimal places.':'Enter a quantity that converts to whole base units.');
    const unitCostMinor=minorAmount(row.cost);
    const totalMinor=minorForQuantity(unitCostMinor,quantity);
    if (!Number.isSafeInteger(totalMinor)) throw new Error('Purchase value is too large.');
    return {productId:row._id,quantity,...(row.unit?{unit:row.unit}:{}),unitCostMinor};
  });
}
export function quantityItems(rows,values,remaining) {
  const items=rows.flatMap(row=>{
    const raw=values[row.productId];
    if(raw===undefined||raw===''||Number(raw)===0)return [];
    const quantity=Number(raw);
    const converted=baseMicros(quantity,row.unit,row.baseUnit??row.unit,[{unit:row.unit,baseNumerator:row.conversionNumerator??1,baseDenominator:row.conversionDenominator??1}]);
    if(!Number.isFinite(quantity)||quantity<=0||converted===null||(!row.fractionalQuantity&&converted%1_000_000!==0)||quantity>remaining(row)+0.0000001)throw new Error('Check quantities against the available units.');
    return [{productId:row.productId,quantity}];
  });
  if(!items.length)throw new Error('Enter at least one quantity.');
  return items;
}
const quantityMicro = value => {const text=String(value);if(/[eE]/.test(text))return null;const [whole,fraction='']=text.split('.');if(fraction.length>6)return null;return BigInt(whole||'0')*1_000_000n+BigInt((fraction+'000000').slice(0,6));};
export function returnQuantities(receipt,events) {
  return Object.fromEntries(receipt.items.map(row=>{
    const returned=events.reduce((sum,event)=>sum+BigInt(event.kind==='REVERSAL'?-1:1)*event.items.filter(i=>i.productId===row.productId).reduce((n,i)=>n+(quantityMicro(i.quantity)??0n),0n),0n),total=quantityMicro(row.quantity);
    if(total===null||returned<0n||returned>total)throw new Error('Return history needs review.');
    return [row.productId,{returned:Number(returned)/1_000_000,eligible:Number(total-returned)/1_000_000}];
  }));
}
