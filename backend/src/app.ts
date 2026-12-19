import express from "express";
import { type Response, type Request, type NextFunction, type Errback } from "express";
import "dotenv/config";
import cookieParser from "cookie-parser";
import { userRouter } from './routes/user.route.js'
import { categoryRouter } from './routes/category.route.js'
import cors from "cors";
import { productRouter } from "./routes/product.route.js";
import { orderRouter } from "./routes/order.routes.js";
import { apiError } from "./utils/apiError.js";
import { customerRouter } from "./routes/customer.route.js";
import { aiRouter } from "./routes/ai.route.js";
import { adminRouter } from "./routes/admin.route.js";
import {businessAccountsRouter} from './routes/businessAccounts.route.js';
import {purchaseRouter} from './routes/purchase.route.js';
import {imageRouter} from './routes/image.route.js';
import {backupRouter} from './routes/backup.route.js';
import {beginBusinessMutation,endBusinessMutation,isBackupRunning} from './utils/backupService.js';
import mongoose from 'mongoose';
import path from 'node:path';
import {existsSync} from 'node:fs';
import {isStandaloneMode} from './utils/standaloneMode.js';

const app = express()

app.use(cors((req,callback)=>{
    if(isStandaloneMode()){
        const origin=req.get('origin');
        const sameOrigin=!!origin&&origin===`${req.protocol}://${req.get('host')}`;
        callback(null,{origin:sameOrigin?origin:false,credentials:true});
        return;
    }
    callback(null,{origin:process.env.CORS_ORIGIN||'*',credentials:true});
}));

app.use(express.urlencoded({extended: true, limit: '16kb'}))
app.use(express.json({limit: '16kb'}))
app.use(cookieParser())

app.get('/health/ready',async(req,res)=>{
    try{
        if(mongoose.connection.readyState!==1||!mongoose.connection.db)return res.status(503).json({status:'starting'});
        const hello=await mongoose.connection.db.admin().command({hello:1});
        const expectedSet=process.env.MONGO_REPLICA_SET||'digishop-rs';
        const expectedDb=process.env.MONGO_DB_NAME||'inventory-store';
        if(hello.isWritablePrimary!==true||hello.setName!==expectedSet||mongoose.connection.name!==expectedDb)
            return res.status(503).json({status:'database-not-ready'});
        const instanceId=process.env.DIGISHOP_INSTANCE_ID;
        return res.status(200).json({status:'ready',replicaSet:expectedSet,database:expectedDb,instanceId:req.get('x-digishop-instance')===instanceId?instanceId:null});
    }catch{
        return res.status(503).json({status:'database-not-ready'});
    }
});

app.post('/health/shutdown',(req,res)=>{
    const token=process.env.DIGISHOP_INSTANCE_ID;
    const remote=req.ip?.replace(/^::ffff:/,'');
    if(!token||req.get('x-digishop-instance')!==token||!['127.0.0.1','::1'].includes(remote||''))return res.status(404).end();
    res.status(202).json({status:'shutting-down'});
    process.send?.({type:'shutdown'});
});

app.use('/api/v2',(req,res,next)=>{
    if(!isStandaloneMode())return next();
    if(!req.path.startsWith('/backups')&&!['GET','HEAD','OPTIONS'].includes(req.method)){
        if(isBackupRunning()||!beginBusinessMutation())return next(new apiError(503,'A DigiShop backup or restore is in progress. Wait briefly and retry.'));
        let released=false;let closeGrace:NodeJS.Timeout|undefined;const release=()=>{if(released)return;released=true;if(closeGrace)clearTimeout(closeGrace);endBusinessMutation();};
        res.once('finish',release);res.once('close',()=>{if(!res.writableFinished){closeGrace=setTimeout(release,60_000);closeGrace.unref();}});
    }
    next();
});

app.use('/api/v2/users', userRouter)
app.use('/api/v2/categories', categoryRouter)
app.use('/api/v2/products', productRouter)
app.use('/api/v2/orders', orderRouter)
app.use('/api/v2/customers', customerRouter)
app.use('/api/v2/ai', aiRouter)
if(!isStandaloneMode())app.use('/api/v2/admin', adminRouter)
app.use('/api/v2/accounts', businessAccountsRouter)
app.use('/api/v2/purchases', purchaseRouter)
app.use('/api/v2/images', imageRouter)
if(isStandaloneMode())app.use('/api/v2/backups', backupRouter)

const frontendDist=process.env.DIGISHOP_FRONTEND_DIST;
if(frontendDist&&existsSync(path.join(frontendDist,'index.html'))){
    const resolvedDist=path.resolve(frontendDist);
    app.use((req,res,next)=>{
        res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
        express.static(resolvedDist,{index:false,fallthrough:true})(req,res,next);
    });
    app.use((req,res,next)=>{
        if(req.method==='GET'&&!req.path.startsWith('/api/')&&req.path!=='/health/ready'&&req.accepts('html')){
            res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
            return res.sendFile(path.join(resolvedDist,'index.html'));
        }
        next();
    });
}

app.use((err: apiError, req: Request, res: Response, next: NextFunction) => {

    const status = err.statusCode || 500;
    const hideInternalError = process.env.NODE_ENV === 'production' &&
        (status >= 500 || !(err instanceof apiError));
    res.status(status).json({
        success: false,
        message: hideInternalError ? 'Internal server error' : err.message || 'Something Went Wrong'
    })

})



export {app}

