import 'dotenv/config';
import {app} from './app.js';
import {connectDB} from './db/database.js';
import mongoose from 'mongoose';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Server} from 'node:http';
import {startBackupScheduler,stopBackupScheduler,waitForBackupIdle} from './utils/backupService.js';
import {isStandaloneMode} from './utils/standaloneMode.js';

let activeServer:Server|undefined;
let shutdownPromise:Promise<void>|undefined;

export async function shutdownServer():Promise<void>{
    if(shutdownPromise)return shutdownPromise;
    shutdownPromise=(async()=>{
        stopBackupScheduler();
        await waitForBackupIdle();
        const server=activeServer;
        if(server?.listening){
            await new Promise<void>(resolve=>{
                const timer=setTimeout(()=>{
                    server.closeAllConnections();
                    resolve();
                },2500);
                timer.unref();
                server.close(()=>{clearTimeout(timer);resolve();});
            });
        }
        await mongoose.disconnect().catch(()=>undefined);
    })();
    return shutdownPromise;
}

export async function startServer():Promise<Server>{
    await connectDB();
    const port=Number(process.env.PORT??3001);
    const host=process.env.HOST||'0.0.0.0';
    const server=app.listen(port,host);
    activeServer=server;
    await new Promise<void>((resolve,reject)=>{
        const onError=(error:Error)=>{server.off('listening',onListening);reject(error);};
        const onListening=()=>{server.off('error',onError);resolve();};
        server.once('error',onError);
        server.once('listening',onListening);
    });
    const address=server.address();
    const actualPort=typeof address==='object'&&address?address.port:port;
    console.log(`DigiShop backend listening on ${host}:${actualPort}`);
    if(isStandaloneMode())startBackupScheduler();
    if(process.send)process.send({type:'ready',host,port:actualPort});
    return server;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    let shuttingDown=false;
    const stop=()=>{
        if(shuttingDown)return;
        shuttingDown=true;
        const forcedExit=setTimeout(()=>process.exit(0),5000);
        void shutdownServer().finally(()=>{clearTimeout(forcedExit);process.exit(0);});
    };
    process.on('message',(message:any)=>{if(message?.type==='shutdown')stop();});
    process.on('disconnect',stop);
    process.once('SIGINT',stop);
    process.once('SIGTERM',stop);
    startServer().catch(error=>{
        const standalone=process.env.DIGISHOP_MODE==='standalone';
        const message=standalone
            ? 'Backend startup failed: local MongoDB PRIMARY or loopback port is unavailable.'
            : `Backend startup failed: ${error instanceof Error?error.message:'unknown error'}`;
        console.error(message);
        if(process.send)process.send({type:'startup-error',message});
        void mongoose.disconnect().finally(()=>{process.exitCode=1;});
    });
}
