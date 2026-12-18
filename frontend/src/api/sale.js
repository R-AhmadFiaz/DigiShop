function ratio(line){const base=line.baseUnit??line.unitBase??line.unit;return line.unit===base||!line.unit?{baseNumerator:1,baseDenominator:1}:(line.sellingUnits??[]).find(r=>r.unit===line.unit)??{baseNumerator:1,baseDenominator:1};}
function micro(value){const text=String(value);if(/[eE]/.test(text))return null;const [i,d='']=text.split('.');if(d.length>6)return null;return BigInt(i||'0')*1000000n+BigInt((d+'000000').slice(0,6));}
export function baseQuantityMicros(line){const q=micro(line.quantity);if(q===null)return null;const r=ratio(line),n=BigInt(r.baseNumerator),d=BigInt(r.baseDenominator);return Number((q*n+d/2n)/d);}
export function lineRate(line,saleType){
 const conversion=ratio(line),basePrice=Number(saleType==='WHOLESALE'?line.wholesalePrice:line.retailPrice),price=Number(line.unitPrice??Math.round(basePrice*100*conversion.baseNumerator/conversion.baseDenominator)/100);
 const discount=Number(line.itemDiscount??0);
 return {price,discount,net:Math.round((price-discount)*100)/100};
}
// null means untouched automatic payment; an empty string is a manual edit.
export function salePayment(paid, total) {
  const value = paid ?? total;
  return { value, amount: value === "" ? NaN : Number(value) };
}
export function saleTotals(cart, saleType, discountType, discountValue) {
  const subtotal=cart.reduce((sum,line)=>{const q=micro(line.quantity);return q===null?NaN:sum+Number((BigInt(Math.round(lineRate(line,saleType).net*100))*q+500000n)/1000000n);},0)/100;
  const value = Number(discountValue === "" ? 0 : discountValue);
  const discount =
    discountType === "PERCENTAGE"
      ? (subtotal * value) / 100
      : discountType === "FIXED"
        ? value
        : 0;
  return { subtotal, discount:Math.round(discount*100)/100, total:Math.round((subtotal-Math.round(discount*100)/100)*100)/100 };
}
export function validateSale(
  cart,
  saleType,
  discountType,
  discountValue,
  paidAmount,
  customer,
  quotation = false,
  creditAmount = 0,
) {
  if (!cart.length) return "Add at least one product.";
  if(cart.some(line=>{const base=baseQuantityMicros(line);return base===null||!line.fractionalQuantity&&base%1000000!==0;}))return 'Enter a valid quantity in the configured unit; indivisible products require whole base-unit quantities.';
  if (
    cart.some(
      (line) =>
        !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0,
    )
  )
    return "Quantities must be whole numbers greater than zero.";
  if (
    !quotation &&
    cart.some((line) => {const q=baseQuantityMicros(line);return q===null||q>Math.round(Number(line.stockQuantity)*1_000_000);})
  )
    return "A quantity is greater than the available stock.";
  if (
    saleType === "WHOLESALE" &&
    cart.some(
      (line) =>
        !Number.isFinite(Number(line.wholesalePrice)) ||
        Number(line.wholesalePrice) <= 0,
    )
  )
    return "A product has no wholesale price. Use retail or remove that product.";
  if(cart.some(line=>{const r=lineRate(line,saleType);return line.unitPrice===''||line.itemDiscount===''||[r.price,r.discount].some(v=>!Number.isFinite(v)||v<0||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.000001)||r.discount>r.price;}))return 'Check item prices and per-unit discounts.';
  const { subtotal, total } = saleTotals(
      cart,
      saleType,
      discountType,
      discountValue,
    ),
    value = Number(discountValue === "" ? 0 : discountValue);
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    (discountType === "PERCENTAGE" && value > 100) ||
    (discountType === "FIXED" && value > subtotal)
  )
    return "Check the discount amount.";
  if (!Number.isFinite(total) || total < 0) return "Check the sale total.";
  if (!quotation && (!Number.isFinite(creditAmount) || creditAmount < 0 || creditAmount > total))
    return "Check the store-credit amount.";
  if (!quotation && creditAmount > 0 && !customer)
    return "Select a customer to use store credit.";
  if (
    !quotation &&
    (!Number.isFinite(paidAmount) || paidAmount < 0 || paidAmount + creditAmount > total + (creditAmount > 0 ? 0.0000001 : 0))
  )
    return "Amount paid must be between zero and the sale total.";
  if (!quotation && total - paidAmount - creditAmount > (creditAmount > 0 ? 0.0000001 : 0) && !customer)
    return "Select or create a customer for this credit sale.";
  return "";
}
export const literalSearch = (value) =>
  value.replace(/[.*+?^\u0024{}()|[\]\\]/g, "\\$&");
