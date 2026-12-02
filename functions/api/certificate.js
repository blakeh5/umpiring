// GET ?code=… → a certificate to view and print (its owner or an admin).
import { handle, json, requireUser, HttpError } from '../../src/lib/http.js';

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const code = String(new URL(ctx.request.url).searchParams.get('code') || '').toUpperCase();
  const c = await ctx.env.DB.prepare(
    `SELECT c.id, c.person_id, c.kind, c.level, c.title, c.issued_at, c.expires_on, c.revoked_at, p.first_name, p.last_name, p.registration_id, p.state
       FROM certificates c JOIN people p ON p.id = c.person_id WHERE c.id = ?`
  ).bind(code).first();
  if (!c || (c.person_id !== user.id && !user.roles.includes('admin'))) throw new HttpError(404, 'That certificate was not found.');
  const { person_id, ...out } = c;
  return json({ certificate: out });
});
