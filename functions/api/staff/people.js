// GET → active people's names and roles, for choosing instructors (admins and instructors).
import { handle, json, requireRole } from '../../../src/lib/http.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin', 'instructor');
  const res = await ctx.env.DB.prepare(
    `SELECT p.id, p.first_name, p.last_name, p.club,
            (SELECT GROUP_CONCAT(role, ' ') FROM person_roles r WHERE r.person_id = p.id) AS roles
       FROM people p WHERE p.active = 1 ORDER BY p.last_name, p.first_name`
  ).all();
  return json({ people: res.results });
});
