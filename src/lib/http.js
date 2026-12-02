// Small helpers shared by every API route.

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function problem(status, message, extra = {}) {
  return json({ error: message, ...extra }, status);
}

// Reads a JSON body, refusing anything large or malformed.
export async function readJson(request, maxBytes = 16 * 1024) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'Send JSON.');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'That request is too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'That request could not be read.');
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Wraps a handler so thrown HttpErrors become tidy JSON responses.
export function handle(fn) {
  return async (ctx) => {
    try {
      return await fn(ctx);
    } catch (err) {
      if (err instanceof HttpError) return problem(err.status, err.message);
      console.error(err);
      return problem(500, 'Something went wrong. Please try again.');
    }
  };
}

export function requireUser(ctx) {
  const user = ctx.data && ctx.data.user;
  if (!user) throw new HttpError(401, 'Please sign in.');
  return user;
}

export function requireRole(ctx, ...roles) {
  const user = requireUser(ctx);
  if (!roles.some((r) => user.roles.includes(r))) throw new HttpError(403, 'You do not have access to this.');
  return user;
}

// Blocks cross-site form posts: state-changing requests must come from this site.
export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // same-origin fetches from older browsers, and server-to-server tests
  return origin === new URL(request.url).origin;
}

export const nowIso = () => new Date().toISOString();
export const addMinutes = (min) => new Date(Date.now() + min * 60000).toISOString();
export const addDays = (days) => new Date(Date.now() + days * 86400000).toISOString();
