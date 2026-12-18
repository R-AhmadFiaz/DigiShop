import {automaticReference} from '../utils/references.js';
import { Schema, Types, model, Document } from "mongoose";
import { timeStamp } from "node:console";

export interface IStockLog extends Document{
    supplierSettlementId?: Types.ObjectId,
    sourceReceiptId?: Types.ObjectId,
    purchaseReceiptId?: Types.ObjectId,
    purchaseReference?: string,
    receivingReference?: string,
    adjustmentId?: Types.ObjectId,
    disposition?: 'RESTOCK' | 'DAMAGED',
    returnedQuantity?: number,
    unit?: string,
    baseUnit?: string,
    conversionNumerator?: number,
    conversionDenominator?: number,
    productId: Types.ObjectId,
    quantityDelta: number,
    reason: string,
    referenceId?: Types.ObjectId,
    createdBy: Types.ObjectId,
    saleType?: string,
    shopId: Types.ObjectId,
    invoiceNo: string,
    createdAt: Date,
    updatedAt: Date

}

const stockLogSchema = new Schema<IStockLog>(
    {
        supplierSettlementId:{type:Schema.Types.ObjectId,ref:'SupplierSettlement'},
        sourceReceiptId:{type:Schema.Types.ObjectId,ref:'GoodsReceipt'},
        purchaseReceiptId:{type:Schema.Types.ObjectId,ref:'GoodsReceipt'},
        purchaseReference:String,
        receivingReference:String,
        adjustmentId: {type: Schema.Types.ObjectId, ref: 'InvoiceAdjustment'},
        disposition: {type: String, enum: ['RESTOCK', 'DAMAGED']},
        returnedQuantity: {type: Number, min: 0},
        unit: {type:String},baseUnit:{type:String},
        conversionNumerator:{type:Number,min:1,validate:Number.isSafeInteger},conversionDenominator:{type:Number,min:1,validate:Number.isSafeInteger},
        productId: {
        type: Schema.Types.ObjectId,
        ref: 'Product',
        required: true
        },
        quantityDelta: {
            type: Number,
            required: true,
            default: 0,
            validate:(value:number)=>Number.isFinite(value)&&Math.abs(value*3_000_000-Math.round(value*3_000_000))<0.000001
        },
        reason: {
            type: String,
            required: true,
            default: ""
        },
        referenceId: {
            type: Schema.Types.ObjectId,
            ref: 'Order',
            
        },
        createdBy: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },
        saleType: {
            type: String
        },
        shopId: {
            type: Schema.Types.ObjectId,
            ref: 'Shop',
            required: true
        },
        invoiceNo: {
            type: String,
            default: ''
        }
    }, {timestamps: true})

    stockLogSchema.index({shopId:1,supplierSettlementId:1,productId:1},{unique:true,partialFilterExpression:{supplierSettlementId:{$type:'objectId'}}})
    stockLogSchema.index({productId: 1, createdAt: -1})
    stockLogSchema.index({shopId:1,purchaseReceiptId:1,productId:1},{unique:true,partialFilterExpression:{purchaseReceiptId:{$type:'objectId'}}})

automaticReference(stockLogSchema,d=>!d.referenceId&&!d.purchaseReceiptId&&!d.supplierSettlementId?'SA':undefined);
export const StockLog = model<IStockLog>('StockLog', stockLogSchema)
