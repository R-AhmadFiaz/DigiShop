import {Document, Types, Schema, model} from "mongoose";

export interface IProduct extends Document {
    name: string,
    description?: string,
    slug: string,
    brand: string,
    category: Types.ObjectId
    unit: string,
    fractionalQuantity?: boolean,
    purchaseUnits?: {unit:string,baseNumerator:number,baseDenominator:number}[],
    sellingUnits?: {unit:string,baseNumerator:number,baseDenominator:number}[],
    costPrice: number,
    averageCostMinor?: number | null,
    latestPurchaseCostMinor?: number | null,
    retailPrice: number,
    wholesalePrice?: number,
    stockQuantity: number,
    minStockThreshold: number,
    shopId: Types.ObjectId,
    createdAt: Date,
    updatedAt: Date
}


const productSchema = new Schema<IProduct>(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            index: true

        },
        description: {
            type: String,
            default: ""

        },
        slug: {
            type: String,
            required: true,
            lowercase: true
            
        },
        brand: {
            type: String,
            required: true,
            index: true
        },
        unit: {
            type: String,
            default: 'pcs',
            trim: true,
            lowercase: true

        },
        fractionalQuantity:{type:Boolean,default:false},
        purchaseUnits:{type:[new Schema({unit:{type:String,required:true,lowercase:true,trim:true},baseNumerator:{type:Number,required:true,min:1,max:1_000_000_000,validate:Number.isSafeInteger},baseDenominator:{type:Number,required:true,min:1,max:1_000_000_000,validate:Number.isSafeInteger}},{_id:false})],default:[]},
        sellingUnits:{type:[new Schema({unit:{type:String,required:true,lowercase:true,trim:true},baseNumerator:{type:Number,required:true,min:1,max:1_000_000_000,validate:Number.isSafeInteger},baseDenominator:{type:Number,required:true,min:1,max:1_000_000_000,validate:Number.isSafeInteger}},{_id:false})],default:[]},
        category: {
            type: Schema.Types.ObjectId,
            ref: 'Category',
            required: true

        },
        costPrice: {
            type: Number,
            min: [0,'Cost cant be negative'],
            default: 0,
            required: true

        },
        // Weighted-average inventory cost in integer paisa. Missing/null means
        // the existing stock has no reliable cost basis and must not be guessed.
        averageCostMinor: {
            type: Number,
            min: 0,
            validate: (value: number | null) => value === null || Number.isSafeInteger(value),
            default: null
        },
        latestPurchaseCostMinor: {
            type: Number,
            min: 0,
            validate: (value: number | null) => value === null || Number.isSafeInteger(value),
            default: null
        },
        retailPrice: {
            type: Number,
            min: [0,'Cost cant be negative'],
            default: 0,
            required: true

        },
        wholesalePrice: {
            type: Number,
            min: [0,'Cost cant be negative'],
            default: 0

        },
        stockQuantity: {
            type: Number,
            min: [0,'Stock cannot be negative'],
            validate:(value:number)=>Number.isFinite(value)&&Math.abs(value*3_000_000-Math.round(value*3_000_000))<0.000001,
            default: 0,
            required: true

        },
        minStockThreshold: {
            type: Number,
            min: [0,'Cost cant be negative'],
            default: 0,
            required: true

        },
        shopId: {
            type: Schema.Types.ObjectId,
            ref: 'Shop',
            required: true
        }

    }, {timestamps: true})

    productSchema.index({ name: "text", brand: "text" });
    productSchema.index({ shopId: 1, slug: 1 }, {unique: true});


export const Product = model<IProduct>('Product', productSchema)



