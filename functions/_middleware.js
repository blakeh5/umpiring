import { loadUser } from '../src/lib/session.js';
import { problem, sameOrigin } from '../src/lib/http.js';

const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'strict-transport-security': 'max-age=31536000',
};

export async function onRequest(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  ctx.data = ctx.data || {};

  // Preview builds (branch-name.umpiring.pages.dev) share the settings of the live site, including its
  // database, unless a separate preview database is set up. Until then, previews are switched off.
  const preview = url.hostname.endsWith('.umpiring.pages.dev');
  if (preview && env.PREVIEW_DATABASE !== '1') {
    return new Response('Preview sites are switched off until they have their own database. See SETUP.md.', { status: 503, headers: { 'content-type': 'text/plain' } });
  }

  if (url.pathname.startsWith('/api/')) {
    if (request.method !== 'GET' && request.method !== 'HEAD' && !sameOrigin(request)) {
      return problem(403, 'Requests must come from this site.');
    }
    ctx.data.user = await loadUser(env.DB, request);
  }

  const res = await ctx.next();
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}
