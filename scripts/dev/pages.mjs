// Imitates Cloudflare Pages: static files from /public and file-based routes from /functions.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(new URL('../..', import.meta.url).pathname);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};

async function loadModule(file) {
  return import(pathToFileURL(file).href);
}

async function staticResponse(pathname) {
  let file = join(ROOT, 'public', decodeURIComponent(pathname));
  if (!file.startsWith(join(ROOT, 'public'))) return new Response('Not found', { status: 404 });
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) file = join(ROOT, 'public', 'index.html'); // single-page app fallback
  return new Response(readFileSync(file), { headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream' } });
}

export function makeHandler(env) {
  return async function handle(request) {
    const url = new URL(request.url);
    const middleware = await loadModule(join(ROOT, 'functions', '_middleware.js'));
    const ctx = { request, env, data: {}, params: {} };
    ctx.next = async () => {
      if (!url.pathname.startsWith('/api/')) return staticResponse(url.pathname);
      const file = join(ROOT, 'functions', `${url.pathname.replace(/\/$/, '')}.js`);
      if (!existsSync(file)) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      const mod = await loadModule(file);
      const m = request.method[0] + request.method.slice(1).toLowerCase();
      const fn = mod[`onRequest${m}`] || mod.onRequest;
      if (!fn) return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
      return fn(ctx);
    };
    return middleware.onRequest(ctx);
  };
}
