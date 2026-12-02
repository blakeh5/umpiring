// POST { email } → sends a one-time code if the email is on the roster.
// The answer is the same whether or not the email is known, so the roster can't be guessed.

import { handle, json, readJson, HttpError, addMinutes } from '../../../src/lib/http.js';
import { randomCode, sha256Hex } from '../../../src/lib/crypto.js';
import { sendSignInCode } from '../../../src/lib/mail.js';

const WINDOW_MIN = 15;
const MAX_CODES_PER_WINDOW = 3;
const CODE_MINUTES = 10;
const GENERIC = 'If that email is on the umpire roster, a 6-digit code is on its way. It expires in 10 minutes.';

export const onRequestPost = handle(async ({ request, env }) => {
  const body = await readJson(request);
  const email = String(body.email || '').trim().toLowerCase();
  if (!email || email.length > 254 || !email.includes('@')) throw new HttpError(400, 'Enter your email address.');

  const person = await env.DB
    .prepare('SELECT id, first_name, email FROM people WHERE email = ? AND active = 1')
    .bind(email)
    .first();
  if (!person) return json({ ok: true, message: GENERIC });

  const since = new Date(Date.now() - WINDOW_MIN * 60000).toISOString();
  const recent = await env.DB
    .prepare('SELECT COUNT(*) AS n FROM login_codes WHERE person_id = ? AND created_at > ?')
    .bind(person.id, since)
    .first();
  if (recent.n >= MAX_CODES_PER_WINDOW) return json({ ok: true, message: GENERIC });

  const code = randomCode();
  await env.DB.batch([
    // Any earlier unused code stops working once a new one is issued.
    env.DB.prepare('UPDATE login_codes SET used_at = ? WHERE person_id = ? AND used_at IS NULL')
      .bind(new Date().toISOString(), person.id),
    env.DB.prepare('INSERT INTO login_codes (person_id, code_hash, expires_at) VALUES (?, ?, ?)')
      .bind(person.id, await sha256Hex(`${env.CODE_PEPPER || ''}:${person.id}:${code}`), addMinutes(CODE_MINUTES)),
  ]);
  await sendSignInCode(env, person.email, person.first_name, code);

  // Local testing only: never honoured on a real host.
  const host = new URL(request.url).hostname;
  const dev = env.DEV_MODE === '1' && (host === 'localhost' || host === '127.0.0.1');
  return json({ ok: true, message: GENERIC, ...(dev ? { devCode: code } : {}) });
});
