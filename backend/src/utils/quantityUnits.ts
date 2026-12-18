import {apiError} from './apiError.js';

// Three million ticks per base unit preserves six-place entered quantities and
// makes the common exact 1/3 gaz-per-foot conversion lossless across receipts.
export const QUANTITY_SCALE = 3_000_000;
export type UnitConversion = {unit:string,baseNumerator:number,baseDenominator:number};

function whole(value:unknown,min:number,max:number){
    if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max)throw new apiError(400,'Invalid unit conversion');
    return Number(value);
}
export function normalizeUnit(value:unknown){
    if(typeof value!=='string'||!value.trim()||value.trim().length>24)throw new apiError(400,'Unit name must contain 1 to 24 characters');
    return value.trim().toLowerCase();
}
export function validateConversions(base:unknown,values:unknown):UnitConversion[]{
    const baseUnit=normalizeUnit(base);
    if(values===undefined)return [];
    if(!Array.isArray(values)||values.length>12)throw new apiError(400,'Provide at most 12 additional unit conversions');
    const seen=new Set([baseUnit]);
    return values.map(value=>{
        if(!value||typeof value!=='object')throw new apiError(400,'Invalid unit conversion');
        const unit=normalizeUnit((value as any).unit),baseNumerator=whole((value as any).baseNumerator,1,1_000_000_000),baseDenominator=whole((value as any).baseDenominator,1,1_000_000_000);
        if(seen.has(unit))throw new apiError(400,'Unit names must be unique per product');seen.add(unit);
        return {unit,baseNumerator,baseDenominator};
    });
}
export function quantityMicros(value:unknown,fractional:boolean,field='quantity'){
    if(typeof value!=='number'||!Number.isFinite(value)||value<=0)throw new apiError(400,`Enter a positive ${field}`);
    const text=String(value);
    if(/[eE]/.test(text))throw new apiError(400,`Invalid ${field} precision`);
    const [integer,decimal='']=text.split('.');
    if(decimal.length>6||(!fractional&&decimal.length>0&&/[1-9]/.test(decimal)))throw new apiError(400,fractional?`${field} supports at most six decimal places`:`${field} must be a whole quantity`);
    const micros=BigInt(integer??'0')*BigInt(QUANTITY_SCALE)+BigInt((decimal+'000000').slice(0,6))*3n;
    if(micros<=0n||micros>BigInt(Number.MAX_SAFE_INTEGER))throw new apiError(400,`Invalid ${field}`);
    return Number(micros);
}
export function conversionFor(product:any,unit:unknown,kind:'purchase'|'selling'){
    const normalized=normalizeUnit(unit??product.unit);
    if(normalized===normalizeUnit(product.unit))return {unit:normalized,baseNumerator:1,baseDenominator:1};
    const config=kind==='purchase'?product.purchaseUnits:product.sellingUnits;
    const found=Array.isArray(config)?config.find((row:any)=>row.unit===normalized):undefined;
    if(!found)throw new apiError(400,`Unit ${normalized} is not configured for this product`);
    return {unit:normalized,baseNumerator:whole(found.baseNumerator,1,1_000_000_000),baseDenominator:whole(found.baseDenominator,1,1_000_000_000)};
}
export function toBaseMicros(quantity:number,conversion:{baseNumerator:number,baseDenominator:number}){
    const numerator=BigInt(quantity)*BigInt(conversion.baseNumerator),denominator=BigInt(conversion.baseDenominator);
    const rounded=(numerator+denominator/2n)/denominator;
    if(rounded<=0n||rounded>BigInt(Number.MAX_SAFE_INTEGER))throw new apiError(400,'Converted quantity exceeds the supported range');
    return Number(rounded);
}
export function microsNumber(value:number){
    if(!Number.isSafeInteger(value)||value<0)throw new apiError(409,'Inventory quantity requires reconciliation');
    return value/QUANTITY_SCALE;
}
export function stockMicros(value:unknown){
    if(typeof value!=='number'||!Number.isFinite(value)||value<0||Math.abs(value*QUANTITY_SCALE-Math.round(value*QUANTITY_SCALE))>0.000001)throw new apiError(409,'Inventory quantity precision requires reconciliation');
    return Math.round(value*QUANTITY_SCALE);
}
export function minorForQuantity(unitMinor:number,quantityMicros:number){
    whole(unitMinor,0,Number.MAX_SAFE_INTEGER);whole(quantityMicros,0,Number.MAX_SAFE_INTEGER);
    const result=(BigInt(unitMinor)*BigInt(quantityMicros)+BigInt(QUANTITY_SCALE/2))/BigInt(QUANTITY_SCALE);
    if(result>BigInt(Number.MAX_SAFE_INTEGER))throw new apiError(400,'Amount exceeds the safe money range');
    return Number(result);
}
export function costPerBaseMinor(totalMinor:number,baseQuantityMicros:number){
    whole(totalMinor,0,Number.MAX_SAFE_INTEGER);whole(baseQuantityMicros,1,Number.MAX_SAFE_INTEGER);
    const result=(BigInt(totalMinor)*BigInt(QUANTITY_SCALE)+BigInt(baseQuantityMicros/2))/BigInt(baseQuantityMicros);
    if(result>BigInt(Number.MAX_SAFE_INTEGER))throw new apiError(409,'Unit cost exceeds the safe money range');
    return Number(result);
}
export function priceForConversion(baseUnitMinor:number,conversion:{baseNumerator:number,baseDenominator:number}){
    whole(baseUnitMinor,0,Number.MAX_SAFE_INTEGER);
    const numerator=BigInt(baseUnitMinor)*BigInt(conversion.baseNumerator),denominator=BigInt(conversion.baseDenominator);
    const result=(numerator+denominator/2n)/denominator;
    if(result>BigInt(Number.MAX_SAFE_INTEGER))throw new apiError(400,'Converted price exceeds the safe money range');
    return Number(result);
}
