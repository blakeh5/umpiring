// The attendance screen for admins and instructors.
// GET ?session=N → the session, plus every active person with their reply and whether they're marked present.
// POST { sessionId, personId, present } → ticks or unticks one person.
// POST { sessionId, allGoing: true } → marks everyone who replied "going" as present.
// POST { sessionId, newPerson: { first_name, last_name, email } } → adds someone new to the roster and marks them present.

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { isEmail, text, int, audit, createPerson } from '../../../src/lib/util.js';
import { today } from '../../../src/lib/pd-data.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin', 'instructor');
  const id = int(new URL(ctx.request.url).searchParams.get('session'), 'a session');
  const db = ctx.env.DB;
  const session = await db.prepare('SELECT * FROM training_sessions WHERE id = ?').bind(id).first();
  if (!session) throw new HttpError(404, 'That session was not found.');
  const people = await db.prepare(
    `SELECT p.id, p.first_name, p.last_name, p.club, p.level,
            (SELECT response FROM rsvps r WHERE r.session_id = ?1 AND r.person_id = p.id) AS response,
            EXISTS (SELECT 1 FROM attendance a WHERE a.session_id = ?1 AND a.person_id = p.id) AS present,
            EXISTS (SELECT 1 FROM session_instructors i WHERE i.session_id = ?1 AND i.person_id = p.id) AS instructor
       FROM people p WHERE p.active = 1 ORDER BY p.last_name, p.first_name`
  ).bind(id).all();
  return json({ today: today(ctx.env), session, people: people.results });
});

export const onRequestPost = handle(async (ctx) => {
  const user = requireRole(ctx, 'admin', 'instructor');
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  const sessionId = int(b.sessionId, 'a session');
  const s = await db.prepare('SELECT id, status, session_date FROM training_sessions WHERE id = ?').bind(sessionId).first();
  if (!s) throw new HttpError(404, 'That session was not found.');
  if (s.status !== 'published') throw new HttpError(400, 'That session has been cancelled.');
  if (s.session_date > today(ctx.env)) throw new HttpError(400, "Attendance can be marked from the day of the session.");
  const mark = (pid) => db.prepare('INSERT OR IGNORE INTO attendance (session_id, person_id, confirmed_by) VALUES (?, ?, ?)').bind(sessionId, pid, user.id);

  if (b.allGoing) {
    const r = await db.prepare(
      `INSERT OR IGNORE INTO attendance (session_id, person_id, confirmed_by)
       SELECT session_id, person_id, ? FROM rsvps WHERE session_id = ? AND response = 'going'`
    ).bind(user.id, sessionId).run();
    await audit(db, user.id, 'attendance-all-going', sessionId, { added: r.meta.changes });
    return json({ ok: true, added: r.meta.changes });
  }

  if (b.newPerson) {
    const n = b.newPerson;
    const v = {
      first_name: text(n.first_name, { required: true, max: 80, label: 'First name' }),
      last_name: text(n.last_name, { required: true, max: 80, label: 'Last name' }),
      email: String(n.email || '').trim().toLowerCase(),
    };
    if (!isEmail(v.email)) throw new HttpError(400, "That email address doesn't look right.");
    const existing = await db.prepare('SELECT id, first_name, last_name FROM people WHERE email = ?').bind(v.email).first();
    const pid = existing ? existing.id : await createPerson(db, v);
    await mark(pid).run();
    await audit(db, user.id, existing ? 'attendance-add' : 'attendance-new-person', sessionId, { personId: pid });
    return json({ ok: true, personId: pid, existing: Boolean(existing) });
  }

  const pid = int(b.personId, 'a person');
  const p = await db.prepare('SELECT id FROM people WHERE id = ? AND active = 1').bind(pid).first();
  if (!p) throw new HttpError(404, 'That person is not on the roster.');
  if (b.present) await mark(pid).run();
  else await db.prepare('DELETE FROM attendance WHERE session_id = ? AND person_id = ?').bind(sessionId, pid).run();
  await audit(db, user.id, b.present ? 'attendance-add' : 'attendance-remove', sessionId, { personId: pid });
  return json({ ok: true });
});
