// POST { email, code } → signs the person in with a session cookie.

import { handle, json, readJson, HttpError, nowIso } from '../../../src/lib/http.js';
import { sha256Hex, safeEqual } from '../../../src/lib/crypto.js';
import { createSession, sessionCookie } from '../../../src/lib/session.js';

const MAX_ATTEMPTS = 5;
const WRONG = 'That code is wrong or has expired. Check it, or ask for a new one.';

export const onRequestPost = handle(async ({ request, env }) => {
  const body = await readJson(request);
  const email = String(body.email || '').trim().toLowerCase();
  const code = String(body.code || '').replace(/\s+/g, '');
  if (!email || !/^\d{6}$/.test(code)) throw new HttpError(400, 'Enter the 6-digit code from your email.');

  const person = await env.DB.prepare('SELECT id FROM people WHERE email = ? AND active = 1').bind(email).first();
  if (!person) throw new HttpError(400, WRONG);

  const row = await env.DB
    .prepare(
      `SELECT id, code_hash, expires_at, attempts FROM login_codes
        WHERE person_id = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1`
    )
    .bind(person.id)
    .first();
  if (!row || row.expires_at < nowIso() || row.attempts >= MAX_ATTEMPTS) throw new HttpError(400, WRONG);

  const hash = await sha256Hex(`${env.CODE_PEPPER || ''}:${person.id}:${code}`);
  if (!safeEqual(hash, row.code_hash)) {
    await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
    throw new HttpError(400, WRONG);
  }

  await env.DB.prepare('UPDATE login_codes SET used_at = ? WHERE id = ?').bind(nowIso(), row.id).run();
  const token = await createSession(env.DB, person.id);
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action) VALUES (?, ?)').bind(person.id, 'sign-in').run();
  await env.DB.prepare('UPDATE people SET last_sign_in_at = ? WHERE id = ?').bind(nowIso(), person.id).run();
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token) });
});
