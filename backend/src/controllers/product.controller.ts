import { Product, type IProduct } from "../models/product.model.js";
import { apiError } from "../utils/apiError.js";
import { apiResponse } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { type Request, type Response, type NextFunction } from "express";
import { generateSlug } from "../utils/generateSlug.js";
import { Category } from "../models/category.model.js";
import { StockLog } from "../models/stockLog.model.js";
import mongoose from "mongoose";
import { productPage, wantsPage } from "../utils/pagedLists.js";
import {moneyMinor} from "../utils/invoiceAccounting.js";
import {validateConversions,quantityMicros,microsNumber,stockMicros} from '../utils/quantityUnits.js';


export const createProduct = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {

    const {name, description, brand, category, unit,
          costPrice, retailPrice, wholesalePrice, stockQuantity,
          minStockThreshold, fractionalQuantity=false, purchaseUnits, sellingUnits} = req.body

          const {shopId} = req.user

          if (!name || !brand || !category || !unit 
              || costPrice === null || costPrice === undefined
              || retailPrice === null || retailPrice === undefined
              || stockQuantity === null || stockQuantity === undefined
              || minStockThreshold === null) {
            throw new apiError(400, 'All Field are required')
          }

          const catExist = await Category.findOne({_id: category, shopId})

          if (!catExist) {
            throw new apiError(404, 'Category not Found')
          }

          

          const slug = generateSlug(`${name} ${brand}`)
          if(typeof fractionalQuantity!=='boolean')throw new apiError(400,'Fractional quantity setting must be true or false');
          const configuredPurchaseUnits=validateConversions(unit,purchaseUnits),configuredSellingUnits=validateConversions(unit,sellingUnits);
          const openingMicros=stockQuantity===0?0:quantityMicros(stockQuantity,!!fractionalQuantity,'opening stock');

          const productExist = await Product.findOne({slug, shopId})

          if (productExist) {
            throw new apiError(409, 'Prouct of this name already Exist')
          }

          const session = await mongoose.startSession()
          session.startTransaction()
          let product
          try {
            ;[product] = await Product.create([{
              name: name.trim(), slug, description, brand, category, unit, fractionalQuantity, purchaseUnits:configuredPurchaseUnits,sellingUnits:configuredSellingUnits,
              costPrice, averageCostMinor: stockQuantity > 0 ? moneyMinor(costPrice) : null,
              latestPurchaseCostMinor: null, retailPrice, wholesalePrice, stockQuantity:microsNumber(openingMicros), minStockThreshold, shopId
            }], {session})
            if (!product) throw new apiError(500, 'Product creation failed')
            if (stockQuantity > 0) await StockLog.create([{
              productId: product._id, quantityDelta: stockQuantity, unit:product.unit,baseUnit:product.unit,conversionNumerator:1,conversionDenominator:1,reason: 'OPENING_STOCK',
              createdBy: req.user._id, shopId
            }], {session})
            await session.commitTransaction()
          } catch (error) {
            await session.abortTransaction()
            if (error instanceof apiError) throw error
            if ((error as {code?: number}).code === 11000) throw new apiError(409, 'Prouct of this name already Exist')
            throw error
          } finally { await session.endSession() }

          return res.status(201)
          .json(
            new apiResponse(
                201,
                {product},
                'product is created successfully'

            
          ))







    
})

export const searchProduct = asyncHandler(async (req: Request, res: Response) => {

  if (wantsPage(req.query)) {
    return res.status(200).json(new apiResponse(200, await productPage(req.user, req.query), 'Product is fetched successfully'))
  }

  const {search, category} = req.query

  const {shopId} = req.user

  let filter = {}

  if (search) {
    filter = {...filter,

      $or: [{name: {$regex: String(search), $options: 'i'}}, {brand: {$regex: String(search), $options: 'i'}}]
               
    }
  }

  if (category) {
    filter = {...filter, category: String(category)}
  }

  let productQuery = Product.find({...filter, shopId}).populate("category")

  if (req.user.role === "CASHIER") {
  productQuery = productQuery.select("-costPrice -averageCostMinor -latestPurchaseCostMinor")
  }

  const product = await productQuery

  return res.status(200)
  .json(
    new apiResponse(
      200,
      {product},
      'Product is fetched successfully'
    )
  )


})

export const updateProduct = asyncHandler(async (req: Request, res: Response) => {

  const {id} = req.params

  if (!id || id == undefined || typeof id !== 'string') {
    throw new apiError(400, 'Required Proper Id')
  }

  const {name, brand, category, unit, description, retailPrice, stockQuantity, minStockThreshold, costPrice, wholesalePrice,fractionalQuantity,purchaseUnits,sellingUnits} = req.body

  const {shopId} = req.user

  if (stockQuantity !== undefined) throw new apiError(400, 'Use the stock adjustment workflow to change inventory quantities')

  const product = await Product.findOne({_id: id, shopId})

  if (!product) {
    throw new apiError(404, 'Product not Found')
  }
  if(unit!==undefined&&(typeof unit!=='string'||!unit.trim()))throw new apiError(400,'Required valid name, brand and unit');
  if(unit!==undefined&&unit.trim().toLowerCase()!==product.unit)throw new apiError(409,'Established base units cannot be changed; create a separate product if the base unit was set incorrectly');
  if(fractionalQuantity!==undefined&&typeof fractionalQuantity!=='boolean')throw new apiError(400,'Fractional quantity setting must be true or false');
  if(fractionalQuantity!==undefined&&fractionalQuantity!==product.fractionalQuantity&&product.stockQuantity>0)throw new apiError(409,'Fractional quantity policy cannot change while stock remains');
  if(purchaseUnits!==undefined)product.purchaseUnits=validateConversions(product.unit,purchaseUnits) as any;
  if(sellingUnits!==undefined)product.sellingUnits=validateConversions(product.unit,sellingUnits) as any;
  if(fractionalQuantity!==undefined)product.fractionalQuantity=fractionalQuantity;

  for (const value of [name, brand, unit]) {
    if (value !== undefined && (typeof value !== 'string' || value.trim() === '')) {
      throw new apiError(400, 'Required valid name, brand and unit')
    }
  }
  if (description !== undefined && typeof description !== 'string') {
    throw new apiError(400, 'Required valid description')
  }
  if (category !== undefined) {
    if (typeof category !== 'string' || !mongoose.isValidObjectId(category)) {
      throw new apiError(400, 'Required valid category')
    }
    const catExist = await Category.findOne({_id: category, shopId})
    if (!catExist) throw new apiError(404, 'Category not Found')
  }
  if (name !== undefined || brand !== undefined) {
    const slug = generateSlug(`${name !== undefined ? name.trim() : product.name} ${brand !== undefined ? brand.trim() : product.brand}`)
    const productExist = await Product.findOne({slug, shopId, _id: {$ne: product._id}})
    if (productExist) throw new apiError(409, 'Prouct of this name already Exist')
    product.slug = slug
  }
  if (name !== undefined) product.name = name.trim()
  if (brand !== undefined) product.brand = brand.trim()
  if (category !== undefined) product.category = new mongoose.Types.ObjectId(category)
  // The established base unit is immutable; only its conversion options change.
  if (description !== undefined) product.description = description

  if (retailPrice !== undefined) {
    product.retailPrice = retailPrice
  }

  if (minStockThreshold !== undefined) {
    product.minStockThreshold = minStockThreshold
  }

  if (costPrice !== undefined) {
    product.costPrice = costPrice
  }

  if (wholesalePrice !== undefined) {
    product.wholesalePrice = wholesalePrice
  }

  let updatedProduct
  try {
    updatedProduct = await product.save()
  } catch (error) {
    if ((error as {code?: number}).code === 11000) {
      throw new apiError(409, 'Prouct of this name already Exist')
    }
    throw error
  }

  await updatedProduct.populate("category")

  return res.status(200)
  .json(
    new apiResponse(
      200,
      {updatedProduct},
      'Product Updated Successfully'
    )
  )



})

function configuredMarkup(name:string):number {
  const raw=process.env[name];
  if(raw===undefined||raw.trim()==='')throw new apiError(409,'Price suggestions are not configured for this installation');
  const value=Number(raw);
  if(!Number.isFinite(value)||value<0||value>10000||Math.abs(value*100-Math.round(value*100))>0.000001)throw new apiError(503,'Price suggestion markup configuration is invalid');
  return Math.round(value*100);
}
export const suggestProductPrices = asyncHandler(async(req:Request,res:Response)=>{
  if(!mongoose.isValidObjectId(req.params.id))throw new apiError(400,'Required Proper Id');
  const product=await Product.findById(req.params.id).where('shopId').equals(req.user.shopId).select('latestPurchaseCostMinor');
  if(!product)throw new apiError(404,'Product not Found');
  if(!Number.isSafeInteger(product.latestPurchaseCostMinor))throw new apiError(409,'A recorded supplier purchase cost is required for price suggestions');
  const cost=BigInt(product.latestPurchaseCostMinor!), retailMarkup=configuredMarkup('DIGISHOP_RETAIL_MARKUP_PERCENT'), wholesaleMarkup=configuredMarkup('DIGISHOP_WHOLESALE_MARKUP_PERCENT');
  const suggested=(markup:number)=>{const result=Number((cost*BigInt(10000+markup)+5000n)/10000n);if(!Number.isSafeInteger(result))throw new apiError(409,'Suggested price exceeds the safe money range');return result;};
  return res.status(200).json(new apiResponse(200,{sourceCostMinor:Number(cost),retailMarkupBasisPoints:retailMarkup,wholesaleMarkupBasisPoints:wholesaleMarkup,
    suggestedRetailPriceMinor:suggested(retailMarkup),suggestedWholesalePriceMinor:suggested(wholesaleMarkup)},'Optional price suggestions'));
});

export const adjustStock = asyncHandler(async (req: Request, res: Response) => {


  // take id for finding product and delta and reason from body
  // check the value is valid and given in req?
  // check if value is 0 so apply check on it
  // check Is product is in db 
  // fetch the stock of current product 
  // currentstock + value = value ? < 0 false
  // save the stock & reason back to document 
  // save the incomming update in stockLog doc and then save it
  // response

  const {id} = req.params
  const {quantityDelta, reason} = req.body
  const {shopId, _id: userID} = req.user

  if (quantityDelta == 0 || typeof quantityDelta !== 'number' || !Number.isFinite(quantityDelta) ) {
    throw new apiError(400, 'Required value')
  }

  if (!reason || typeof reason !== 'string' || reason.trim() == "" ) {
    throw new apiError(400, 'Required reason')
  }

  if (!id || id == undefined || typeof id !== 'string') {
    throw new apiError(400, 'Required Proper Id')
  }



  const product = await Product.findOne({_id: id, shopId})

  if (!product) {
    throw new apiError(404, 'Product not found')
  }
  const deltaMicros=quantityMicros(Math.abs(quantityDelta),!!product.fractionalQuantity,'stock adjustment')*(quantityDelta<0?-1:1);
  const existingMicros=stockMicros(product.stockQuantity),nextMicros=existingMicros+deltaMicros;
  if(nextMicros<0)throw new apiError(400,'Dont have enough stock');

  // const currentStock = product.stockQuantity

  // const result = currentStock + quantityDelta

  // if (result < 0) {
  //   throw new apiError(400, 'Not enough stock')
  // }

  // product.stockQuantity = result

  // await product.save()

  // const stockLog = await StockLog.create({
  //   productId: product._id,
  //   quantityDelta,
  //   reason
  // })

  //                                      now do it with production level way

  const session = await mongoose.startSession()
  
  session.startTransaction()
  try {
    
  
    const updatestock = await Product.findOneAndUpdate(
      {
        _id: product._id,
        stockQuantity: product.stockQuantity,
        averageCostMinor:product.averageCostMinor??null,
        shopId
      },
      {$set:{stockQuantity:microsNumber(nextMicros),...(quantityDelta>0?{averageCostMinor:null}:{})}},
      {new: true, session}
  
    )
  
    if (updatestock == null ) {
  
     throw new apiError(400, 'Dont have enough stock')
    }
  
    const stockLog = await StockLog.create([{
      productId: product._id,
      quantityDelta,
      unit:product.unit,baseUnit:product.unit,conversionNumerator:1,conversionDenominator:1,
      reason,
      createdBy: userID,
      shopId
    }], {session})

  await session.commitTransaction()

  return res.status(200)
  .json(
    new apiResponse(
      200,
      {updatestock, stockLog},
      'Stock is updated Successfully'
    )
  )

   } catch (error) {

    await session.abortTransaction()
    if (error instanceof apiError) {
      throw error
    } else {
      throw new apiError(500, 'Something Went Wrong')
    }
    
  } finally {

    await session.endSession()
  }


})

export const lowStock =  asyncHandler(async (req: Request, res: Response) => {

  // take the id of product (if i wanna chek for individual not recommended)
  // fetch the stockQuantity and lowStockThreshld 
  // check if stockQuantiy go elow the low stock 
  // sedn response


  if (wantsPage(req.query)) {
    const {product, pagination} = await productPage(req.user, req.query, true)
    return res.status(200).json(new apiResponse(200, {counts: pagination.recordCount, Products: product, pagination}, 'Stock is Checked Successfully'))
  }

  const {shopId} = req.user
  const isStockLow = await Product.find({
    shopId,
    $expr: {
      $lte: ["$stockQuantity", "$minStockThreshold"]
    }
    
}).select(req.user.role === "CASHIER" ? "-costPrice -averageCostMinor -latestPurchaseCostMinor" : "")

return res.status(200)
.json(
  new apiResponse(
    200,
    {"counts": (await isStockLow).length,
     "Products": isStockLow},
    'Stock is Checked Successfully'
  )
)



  
})
