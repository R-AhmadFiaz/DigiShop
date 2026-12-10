// Test adapter: serves the real app/api route files on a plain Node HTTP server, routed the way
// Next.js routes them, so the backend tests (written against Express's app.listen) exercise
// exactly the code `next start` runs. Used only by tests.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { corsHeaders, preflightResponse } from '#server/http/cors.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const apiDir = path.join(root, 'app', 'api');

// Route tree from the folder structure.
function scan(dir) {
  const node = { file: null, statics: new Map(), dynamic: null, catchAll: null };
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === 'route.ts') node.file = path.join(dir, entry.name);
    if (!entry.isDirectory()) continue;
    const child = scan(path.join(dir, entry.name));
    const catchAll = /^\[\.\.\.(\w+)\]$/.exec(entry.name), dynamic = /^\[(\w+)\]$/.exec(entry.name);
    if (catchAll) node.catchAll = { name: catchAll[1], node: child };
    else if (dynamic) node.dynamic = { name: dynamic[1], node: child };
    else node.statics.set(entry.name, child);
  }
  return node;
}
const tree = { file: null, statics: new Map([['api', scan(apiDir)]]), dynamic: null, catchAll: null };

// Next.js precedence: static segment, then [param], then [...catchAll].
function match(node, segments, params = {}) {
  if (segments.length === 0) return node.file ? { file: node.file, params } : null;
  const [head, ...rest] = segments;
  const fixed = node.statics.get(head);
  const viaStatic = fixed && match(fixed, rest, params);
  if (viaStatic) return viaStatic;
  if (node.dynamic) {
    const viaDynamic = match(node.dynamic.node, rest, { ...params, [node.dynamic.name]: head });
    if (viaDynamic) return viaDynamic;
  }
  if (node.catchAll?.node.file) return { file: node.catchAll.node.file, params: { ...params, [node.catchAll.name]: segments } };
  return null;
}

const modules = new Map();
const load = file => {
  if (!modules.has(file)) modules.set(file, import(pathToFileURL(file).href));
  return modules.get(file);
};

// Importing the Express app loaded every router, controller and model; load every route file too.
const allRoutes = [];
(function collect(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) collect(path.join(dir, entry.name));
    else if (entry.name === 'route.ts') allRoutes.push(path.join(dir, entry.name));
  }
})(apiDir);
await Promise.all(allRoutes.map(load));

const decode = value =>{ try { return decodeURIComponent(value); } catch { return value; } };

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host ?? '127.0.0.1'}`);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v); else if (value !== undefined) headers.set(name, value);
  }
  // next start: x-forwarded-for ??= socket address.
  if (!headers.has('x-forwarded-for') && req.socket.remoteAddress) headers.set('x-forwarded-for', req.socket.remoteAddress);
  const method = req.method.toUpperCase();
  const request = new Request(url, {
    method, headers,
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: Readable.toWeb(req), duplex: 'half' }),
  });
  let response;
  const api = url.pathname === '/api' || url.pathname.startsWith('/api/');
  if (api && method === 'OPTIONS') response = preflightResponse(request);
  else if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    response = new Response(null, { status: 308, headers: { Location: url.pathname.replace(/\/+$/, '') + url.search } });
  } else {
    const segments = url.pathname.split('/').filter(Boolean).map(decode);
    const found = match(tree, segments);
    if (!found) response = new Response('Not found', { status: 404 });
    else {
      const mod = await load(found.file);
      const fn = mod[method] ?? (method === 'HEAD' ? mod.GET : undefined);
      response = fn ? await fn(request, { params: Promise.resolve(found.params) }) : new Response(null, { status: 405 });
    }
    if (api) for (const [name, value] of corsHeaders()) response.headers.append(name, value);
  }
  res.statusCode = response.status;
  for (const [name, value] of response.headers) if (name !== 'set-cookie') res.setHeader(name, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  if (response.body && method !== 'HEAD') res.end(Buffer.from(await response.arrayBuffer()));
  else res.end();
}

export const app = {
  listen(...args) {
    const server = http.createServer((req, res) => {
      handle(req, res).catch(error => {
        console.error(error);
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
    });
    return server.listen(...args);
  },
};

/** Every exported route handler, for route-table tests: { method, path, steps }. */
export async function routeTable() {
  const rows = [];
  const walk = async (dir, parts) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), [...parts, entry.name]);
      else if (entry.name === 'route.ts') {
        const mod = await load(path.join(dir, entry.name));
        for (const [method, handler] of Object.entries(mod)) rows.push({ method, path: '/' + parts.join('/'), steps: handler.steps ?? [], options: handler.options ?? {} });
      }
    }
  };
  await walk(apiDir, ['api']);
  return rows;
}
