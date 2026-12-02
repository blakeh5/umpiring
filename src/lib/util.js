// Validation and audit helpers shared by the admin and staff routes.
import { HttpError } from './http.js';

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const isEmail = (s) => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;
export const STATES = ['SA', 'VIC', 'NSW', 'QLD', 'WA', 'TAS', 'NT', 'ACT'];

export function text(v, { max = 200, required = false, label = 'This field' } = {}) {
  const s = String(v ?? '').trim();
  if (required && !s) throw new HttpError(400, `${label} is needed.`);
  if (s.length > max) throw new HttpError(400, `${label} is too long.`);
  return s || null;
}
export function int(v, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Choose ${label}.`);
  return n;
}

export async function audit(db, actorId, action, target, detail) {
  await db.prepare('INSERT INTO audit_log (actor_id, action, target, detail_json) VALUES (?, ?, ?, ?)')
    .bind(actorId, action, target == null ? null : String(target), detail ? JSON.stringify(detail) : null).run();
}

// A registration number for someone added by hand without one: UE-0001, UE-0002 ...
export async function nextRegistrationId(db) {
  const row = await db.prepare("SELECT MAX(CAST(SUBSTR(registration_id, 4) AS INTEGER)) AS n FROM people WHERE registration_id LIKE 'UE-%'").first();
  return `UE-${String((row && row.n ? row.n : 0) + 1).padStart(4, '0')}`;
}

// Adds a person (umpire role) and returns their id. Email clashes become a friendly error.
export async function createPerson(db, p) {
  const reg = p.registration_id || (await nextRegistrationId(db));
  try {
    const r = await db.prepare(
      'INSERT INTO people (registration_id, first_name, last_name, email, club, state) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(reg, p.first_name, p.last_name, p.email, p.club || null, p.state || 'SA').run();
    const id = r.meta.last_row_id;
    await db.prepare("INSERT OR IGNORE INTO person_roles (person_id, role) VALUES (?, 'umpire')").bind(id).run();
    return id;
  } catch (e) {
    throw clash(e);
  }
}
export function clash(e) {
  const m = String(e && e.message);
  if (/UNIQUE/.test(m) && /email/.test(m)) return new HttpError(409, 'That email is already used by someone on the roster.');
  if (/UNIQUE/.test(m) && /registration_id/.test(m)) return new HttpError(409, 'That registration number is already used.');
  return e;
}
