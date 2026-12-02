// GET → everyone on the roster with their roles (admins only).
// POST { personId, role, on } → grants or removes a role.

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';

const ROLES = ['mentor', 'assessor', 'instructor', 'admin'];

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const res = await ctx.env.DB.prepare(
    `SELECT p.id, p.registration_id, p.first_name, p.last_name, p.email, p.club, p.state, p.level,
            p.expires_on, p.under_18, p.wwcc_expires, p.active,
            (SELECT GROUP_CONCAT(role, ' ') FROM person_roles r WHERE r.person_id = p.id) AS roles
       FROM people p ORDER BY p.last_name, p.first_name`
  ).all();
  return json({ people: res.results });
});

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const body = await readJson(ctx.request);
  const personId = Number(body.personId);
  const role = String(body.role || '');
  if (!Number.isInteger(personId) || !ROLES.includes(role)) throw new HttpError(400, 'Choose a person and a role.');
  if (role === 'admin' && !body.on && personId === admin.id) throw new HttpError(400, "You can't remove your own admin access.");
  const db = ctx.env.DB;
  const exists = await db.prepare('SELECT id FROM people WHERE id = ?').bind(personId).first();
  if (!exists) throw new HttpError(404, 'That person is not on the roster.');
  await db.prepare(body.on
    ? 'INSERT OR IGNORE INTO person_roles (person_id, role) VALUES (?, ?)'
    : 'DELETE FROM person_roles WHERE person_id = ? AND role = ?').bind(personId, role).run();
  await db.prepare('INSERT INTO audit_log (actor_id, action, target, detail_json) VALUES (?, ?, ?, ?)')
    .bind(admin.id, body.on ? 'role-grant' : 'role-remove', String(personId), JSON.stringify({ role }))
    .run();
  return json({ ok: true });
});
