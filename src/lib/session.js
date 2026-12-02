import { randomToken, sha256Hex } from './crypto.js';
import { addDays, nowIso } from './http.js';

export const COOKIE = '__Host-ue_session';
const SESSION_DAYS = 30;

export function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export function sessionCookie(token, maxAgeSeconds = SESSION_DAYS * 86400) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export async function createSession(db, personId) {
  const token = randomToken(32);
  await db
    .prepare('INSERT INTO sessions (token_hash, person_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), personId, addDays(SESSION_DAYS), nowIso())
    .run();
  return token;
}

// Returns the signed-in person with their roles, or null.
export async function loadUser(db, request) {
  const token = readCookie(request, COOKIE);
  if (!token || token.length > 100) return null;
  const hash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT p.id, p.registration_id, p.first_name, p.last_name, p.email, p.club, p.state, p.level,
              p.accredited_on, p.expires_on, p.under_18, s.expires_at AS session_expires
         FROM sessions s JOIN people p ON p.id = s.person_id
        WHERE s.token_hash = ? AND p.active = 1`
    )
    .bind(hash)
    .first();
  if (!row || row.session_expires < nowIso()) return null;
  const roles = await db.prepare('SELECT role FROM person_roles WHERE person_id = ?').bind(row.id).all();
  return { ...row, roles: roles.results.map((r) => r.role), tokenHash: hash };
}

export async function endSession(db, tokenHash) {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}
