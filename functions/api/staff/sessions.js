// Admins and instructors publish, edit and cancel training sessions.
// POST { action: 'save', session: {...}, instructorIds: [] } → returns { id }
// POST { action: 'cancel' | 'restore', id }

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { isDate, text, int, audit } from '../../../src/lib/util.js';

const KINDS = ['theory', 'practical', 'online'];
const LEVELS = ['All', 'Community', 'Association', 'State', 'National'];

export const onRequestPost = handle(async (ctx) => {
  const user = requireRole(ctx, 'admin', 'instructor');
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);

  if (b.action === 'cancel' || b.action === 'restore') {
    const id = int(b.id, 'a session');
    const r = await db.prepare('UPDATE training_sessions SET status = ? WHERE id = ?').bind(b.action === 'cancel' ? 'cancelled' : 'published', id).run();
    if (!r.meta.changes) throw new HttpError(404, 'That session was not found.');
    await audit(db, user.id, `session-${b.action}`, id, null);
    return json({ ok: true, id });
  }
  if (b.action !== 'save' || !b.session) throw new HttpError(400, 'Unknown action.');

  const s = b.session;
  const v = {
    title: text(s.title, { required: true, max: 120, label: 'A title' }),
    kind: KINDS.includes(s.kind) ? s.kind : null,
    level: LEVELS.includes(s.level) ? s.level : 'All',
    session_date: s.session_date,
    start_time: s.start_time ? String(s.start_time) : null,
    hours: Math.round(Number(s.hours) * 100) / 100,
    venue: text(s.venue, { max: 160, label: 'The venue' }),
    link: text(s.link, { max: 400, label: 'The link' }),
    notes: text(s.notes, { max: 2000, label: 'The notes' }),
    capacity: s.capacity === '' || s.capacity == null ? null : Number(s.capacity),
  };
  if (!v.kind) throw new HttpError(400, 'Choose theory, practical or online.');
  if (!isDate(v.session_date)) throw new HttpError(400, 'Choose the date.');
  if (v.start_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.start_time)) throw new HttpError(400, 'Enter the start time like 9:00am.');
  if (!(v.hours > 0 && v.hours <= 12)) throw new HttpError(400, 'Hours should be between 0.25 and 12.');
  if (v.capacity !== null && !(Number.isInteger(v.capacity) && v.capacity > 0)) throw new HttpError(400, 'The cap should be a whole number, or blank.');
  if (v.link && !/^https:\/\//.test(v.link)) throw new HttpError(400, 'Online links should start with https://');
  const instructorIds = [...new Set((b.instructorIds || []).map(Number))].filter(Number.isInteger).slice(0, 10);

  const cols = ['title', 'kind', 'level', 'session_date', 'start_time', 'hours', 'venue', 'link', 'notes', 'capacity'];
  let id;
  if (s.id) {
    id = int(s.id, 'a session');
    const r = await db.prepare(`UPDATE training_sessions SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .bind(...cols.map((c) => v[c]), id).run();
    if (!r.meta.changes) throw new HttpError(404, 'That session was not found.');
  } else {
    const r = await db.prepare(`INSERT INTO training_sessions (${cols.join(', ')}, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?)`)
      .bind(...cols.map((c) => v[c]), user.id).run();
    id = r.meta.last_row_id;
  }
  const valid = instructorIds.length
    ? (await db.prepare(`SELECT id FROM people WHERE id IN (${instructorIds.map(() => '?').join(',')})`).bind(...instructorIds).all()).results.map((r) => r.id)
    : [];
  await db.batch([
    db.prepare('DELETE FROM session_instructors WHERE session_id = ?').bind(id),
    ...valid.map((pid) => db.prepare('INSERT INTO session_instructors (session_id, person_id) VALUES (?, ?)').bind(id, pid)),
  ]);
  await audit(db, user.id, s.id ? 'session-edit' : 'session-add', id, { title: v.title, date: v.session_date });
  return json({ ok: true, id });
});
