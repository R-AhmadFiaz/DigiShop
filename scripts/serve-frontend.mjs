import {createServer} from 'node:http';
import {createReadStream,statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(process.env.DIGISHOP_FRONTEND_DIST || path.join(path.dirname(fileURLToPath(import.meta.url)),'..','frontend','dist'));
const host='127.0.0.1';
const port=Number(process.env.DIGISHOP_FRONTEND_PORT || 5173);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2'};
const server=createServer((req,res)=>{
  let pathname;
  try{pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname)}catch{res.writeHead(400).end();return}
  const candidate=path.resolve(root,'.'+pathname);
  if(candidate!==root&&!candidate.startsWith(root+path.sep)){res.writeHead(403).end();return}
  let file=candidate;
  try{if(statSync(file).isDirectory())file=path.join(file,'index.html');statSync(file)}catch{file=path.join(root,'index.html')}
  const type=types[path.extname(file).toLowerCase()]||'application/octet-stream';
  res.writeHead(200,{'Content-Type':type,'X-Content-Type-Options':'nosniff'});
  createReadStream(file).on('error',()=>{if(!res.headersSent)res.writeHead(404);res.end()}).pipe(res);
});
server.listen(port,host,()=>process.stdout.write('DigiShop frontend listening on http://'+host+':'+port+'\n'));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>process.exit(0)));
