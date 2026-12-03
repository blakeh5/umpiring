// GET ?kind=people|hours|sessions|attendance[&session=N] → a CSV download.
//   people     every person: rego, name, email, club, level, roles, last sign-in (admin)
//   hours      every accredited umpire's training hours and standing (admin)
//   sessions   every session with replies and attendance counts (admin)
//   attendance who replied and who attended, for one session or all of them (admin or instructor)

import { handle, requireRole, HttpError } from '../../../src/lib/http.js';
import { int, audit } from '../../../src/lib/util.js';
import { today } from '../../../src/lib/pd-data.js';
import { complianceRows } from '../../../src/lib/compliance.js';
import { toCsv, csvResponse } from '../../../src/lib/csv-out.js';

const STAND = { met: 'Done for this window', 'on-track': 'On track', 'check-needed': 'Hours done, rules check needed', behind: 'Behind',
  grace: 'Renewal due', dropped: 'Dropped a level', 'accreditation-year': 'Accreditation year' };

export const onRequestGet = handle(async (ctx) => {
  const url = new URL(ctx.request.url);
  const kind = url.searchParams.get('kind');
  const user = requireRole(ctx, 'admin', 'instructor');
  if (kind !== 'attendance' && !user.roles.includes('admin')) throw new HttpError(403, 'You do not have access to this.');
  const db = ctx.env.DB;
  const on = today(ctx.env);
  let name, text, detail = null;

  if (kind === 'people') {
    const r = await db.prepare(
      `SELECT p.registration_id, p.first_name, p.last_name, p.email, p.mobile, p.club, p.state, p.level, p.accredited_on, p.active, p.last_sign_in_at,
              (SELECT GROUP_CONCAT(role, ' ') FROM person_roles WHERE person_id = p.id) AS roles
         FROM people p ORDER BY p.last_name, p.first_name`).all();
    name = `umpires-${on}.csv`;
    text = toCsv(['Registration', 'First name', 'Last name', 'Email', 'Mobile', 'Club', 'State', 'Level', 'Accredited on', 'Active', 'Roles', 'Last signed in'],
      r.results.map((p) => [p.registration_id, p.first_name, p.last_name, p.email, p.mobile, p.club, p.state, p.level, p.accredited_on, p.active ? 'Yes' : 'No', p.roles, (p.last_sign_in_at || '').slice(0, 10)]));
  } else if (kind === 'hours') {
    const { rows } = await complianceRows(db, ctx.env);
    rows.sort((a, b) => a.name.localeCompare(b.name));
    name = `training-hours-${on}.csv`;
    text = toCsv(['Name', 'Club', 'Level held', 'Level now', 'Hours this window', 'Hours needed', 'Window starts (training year)', 'Accredited until', 'Standing', 'Hours short from last window'],
      rows.map((r) => [r.name, r.club, r.held, r.effective, r.hours, r.required, r.windowStart, r.expiresOn, STAND[r.standing] || r.standing, r.previousShort || 0]));
  } else if (kind === 'sessions') {
    const r = await db.prepare(
      `SELECT s.session_date, s.start_time, s.title, s.kind, s.level, s.hours, s.venue, s.status,
              (SELECT COUNT(*) FROM rsvps r WHERE r.session_id = s.id AND r.response = 'going') AS going,
              (SELECT COUNT(*) FROM rsvps r WHERE r.session_id = s.id AND r.response = 'not_going') AS not_going,
              (SELECT COUNT(*) FROM attendance a WHERE a.session_id = s.id) AS attended
         FROM training_sessions s ORDER BY s.session_date DESC, s.start_time`).all();
    name = `training-sessions-${on}.csv`;
    text = toCsv(['Date', 'Start', 'Title', 'Type', 'For', 'Hours', 'Venue', 'Status', 'Going', "Can't make it", 'Attended'],
      r.results.map((s) => [s.session_date, s.start_time, s.title, s.kind, s.level, s.hours, s.venue, s.status, s.going, s.not_going, s.attended]));
  } else if (kind === 'attendance') {
    const sid = url.searchParams.get('session') ? int(url.searchParams.get('session'), 'a session') : null;
    const r = await db.prepare(
      `SELECT s.session_date, s.title, s.hours, p.registration_id, p.first_name, p.last_name, p.club,
              (SELECT response FROM rsvps r WHERE r.session_id = s.id AND r.person_id = p.id) AS response,
              EXISTS (SELECT 1 FROM attendance a WHERE a.session_id = s.id AND a.person_id = p.id) AS attended,
              EXISTS (SELECT 1 FROM session_instructors i WHERE i.session_id = s.id AND i.person_id = p.id) AS instructor
         FROM training_sessions s JOIN people p ON p.id IN (SELECT person_id FROM rsvps WHERE session_id = s.id UNION SELECT person_id FROM attendance WHERE session_id = s.id UNION SELECT person_id FROM session_instructors WHERE session_id = s.id)
        WHERE s.status = 'published' AND (?1 IS NULL OR s.id = ?1) ORDER BY s.session_date DESC, s.title, p.last_name, p.first_name`).bind(sid).all();
    if (sid && !r.results.length) {
      const s = await db.prepare('SELECT 1 AS x FROM training_sessions WHERE id = ?').bind(sid).first();
      if (!s) throw new HttpError(404, 'That session was not found.');
    }
    name = sid ? `attendance-session-${sid}.csv` : `attendance-${on}.csv`;
    detail = { session: sid };
    text = toCsv(['Date', 'Session', 'Registration', 'First name', 'Last name', 'Club', 'Reply', 'Attended', 'Instructor', 'Hours earned'],
      r.results.map((a) => [a.session_date, a.title, a.registration_id, a.first_name, a.last_name, a.club,
        a.response === 'going' ? 'Going' : a.response === 'not_going' ? "Can't make it" : '', a.attended ? 'Yes' : 'No', a.instructor ? 'Yes' : 'No',
        a.attended ? a.hours * (a.instructor ? 2 : 1) : 0]));
  } else throw new HttpError(400, 'Choose what to download.');

  await audit(db, user.id, `export-${kind}`, null, detail);
  return csvResponse(name, text);
});
