// GET → training sessions (upcoming, and the last 18 months), with the signed-in person's reply and attendance.
// POST { sessionId, response: 'going' | 'not_going' | null } → replies to an upcoming session.

import { handle, json, readJson, requireUser, HttpError } from '../../src/lib/http.js';
import { today } from '../../src/lib/pd-data.js';
import { int } from '../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const on = today(ctx.env);
  const from = `${Number(on.slice(0, 4)) - 1}-${on.slice(5, 7)}-01`;
  const res = await ctx.env.DB.prepare(
    `SELECT s.id, s.title, s.kind, s.level, s.session_date, s.start_time, s.hours, s.venue, s.link, s.notes, s.capacity, s.status,
            (SELECT COUNT(*) FROM rsvps r WHERE r.session_id = s.id AND r.response = 'going') AS going,
            (SELECT COUNT(*) FROM attendance a WHERE a.session_id = s.id) AS attended,
            (SELECT MAX(m.sent_at) FROM session_mail m WHERE m.session_id = s.id AND m.kind = 'reminder') AS reminded_at,
            (SELECT response FROM rsvps r WHERE r.session_id = s.id AND r.person_id = ?1) AS my_response,
            EXISTS (SELECT 1 FROM attendance a WHERE a.session_id = s.id AND a.person_id = ?1) AS i_attended,
            EXISTS (SELECT 1 FROM session_instructors i WHERE i.session_id = s.id AND i.person_id = ?1) AS i_instruct,
            (SELECT GROUP_CONCAT(p.first_name || ' ' || p.last_name, ', ') FROM session_instructors i JOIN people p ON p.id = i.person_id
              WHERE i.session_id = s.id) AS instructors,
            (SELECT GROUP_CONCAT(i.person_id) FROM session_instructors i WHERE i.session_id = s.id) AS instructor_ids
       FROM training_sessions s WHERE s.session_date >= ?2 ORDER BY s.session_date, s.start_time`
  ).bind(user.id, from).all();
  return json({ today: on, sessions: res.results });
});

export const onRequestPost = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  const id = int(b.sessionId, 'a session');
  const s = await db.prepare('SELECT session_date, status, capacity FROM training_sessions WHERE id = ?').bind(id).first();
  if (!s) throw new HttpError(404, 'That session was not found.');
  if (s.status !== 'published') throw new HttpError(400, 'That session has been cancelled.');
  if (s.session_date < today(ctx.env)) throw new HttpError(400, 'That session has already happened.');
  if (b.response === null) {
    await db.prepare('DELETE FROM rsvps WHERE session_id = ? AND person_id = ?').bind(id, user.id).run();
    return json({ ok: true });
  }
  if (!['going', 'not_going'].includes(b.response)) throw new HttpError(400, 'Choose going or not going.');
  if (b.response === 'going' && s.capacity) {
    const n = await db.prepare("SELECT COUNT(*) AS n FROM rsvps WHERE session_id = ? AND response = 'going' AND person_id <> ?").bind(id, user.id).first();
    if (n.n >= s.capacity) throw new HttpError(409, 'That session is full.');
  }
  await db.prepare(
    `INSERT INTO rsvps (session_id, person_id, response) VALUES (?, ?, ?)
     ON CONFLICT(session_id, person_id) DO UPDATE SET response = excluded.response, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`
  ).bind(id, user.id, b.response).run();
  return json({ ok: true });
});
