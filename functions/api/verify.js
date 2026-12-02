// GET ?code=ABCDE-FGHJK → public check that a certificate is genuine and whether it's current. No sign-in needed.
import { handle, json, HttpError } from '../../src/lib/http.js';
import { loadPd } from '../../src/lib/pd-data.js';

export const onRequestGet = handle(async (ctx) => {
  const code = String(new URL(ctx.request.url).searchParams.get('code') || '').toUpperCase().trim();
  if (!/^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(code)) throw new HttpError(400, 'Enter the code exactly as it appears on the certificate.');
  const db = ctx.env.DB;
  const c = await db.prepare(
    `SELECT c.id, c.kind, c.level, c.title, c.issued_at, c.revoked_at, c.person_id, p.first_name, p.last_name, p.state
       FROM certificates c JOIN people p ON p.id = c.person_id WHERE c.id = ?`
  ).bind(code).first();
  if (!c) return json({ found: false });
  const s = ((await loadPd(db, ctx.env, c.person_id)).byPerson[c.person_id] || {}).status;
  let current = null;
  if (c.kind === 'accreditation' && s) {
    current = { level: s.effective, held: s.held, until: s.expiresOn, onHold: s.phase === 'dropped' };
  }
  return json({
    found: true, code: c.id, name: `${c.first_name} ${c.last_name}`, state: c.state, kind: c.kind, level: c.level,
    title: c.title, issuedOn: c.issued_at.slice(0, 10), revoked: !!c.revoked_at, current,
  });
});
