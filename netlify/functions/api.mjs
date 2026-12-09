// Netlify Function (current format): runs the portal's API for every /api/* request.
// The database (Netlify Database) is connected automatically - see db.js.
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { createRequire } from 'node:module';

process.env.PORTAL_ON_NETLIFY = '1'; // tells portal.js / db.js they are running online
const require = createRequire(import.meta.url);
const { createApp } = require('../../portal.js');

const app = createApp({ serveStatic: false });

// Hand a web-standard Request to the Express app and collect its answer as a Response.
function runExpress(request, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(request.url);
    const req = new IncomingMessage(new Socket());
    req.method = request.method;
    req.url = url.pathname + url.search;
    req.headers = Object.fromEntries(request.headers); // header names are already lower-case
    req.headers['x-forwarded-proto'] ||= url.protocol.replace(':', '');
    if (body.length) req.headers['content-length'] = String(body.length);
    if (body.length) req.push(body);
    req.push(null);

    const res = new ServerResponse(req);
    const chunks = [];
    const keep = (chunk, enc) => { if (chunk != null && typeof chunk !== 'function') chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8')); };
    res.write = (chunk, enc, cb) => { keep(chunk, enc); if (typeof enc === 'function') enc(); else if (typeof cb === 'function') cb(); return true; };
    res.end = (chunk, enc, cb) => {
      keep(chunk, enc);
      const headers = new Headers();
      for (const [name, value] of Object.entries(res.getHeaders())) {
        for (const v of Array.isArray(value) ? value : [value]) headers.append(name, String(v));
      }
      const noBody = request.method === 'HEAD' || res.statusCode === 204 || res.statusCode === 304;
      resolve(new Response(noBody ? null : Buffer.concat(chunks), { status: res.statusCode, headers }));
      if (typeof enc === 'function') enc(); else if (typeof cb === 'function') cb();
      res.emit('finish');
      return res;
    };
    try { app(req, res, reject); } catch (e) { reject(e); }
  });
}

export default async (request) => {
  try {
    const body = Buffer.from(await request.arrayBuffer());
    return await runExpress(request, body);
  } catch (e) {
    console.error(e);
    return Response.json({ error: 'Server error' }, { status: 500 });
  }
};

export const config = { path: '/api/*' };
