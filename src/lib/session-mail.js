// Who gets which email about a training session, and what it says.
//   invite   → everyone the session is for (Community also covers people not yet accredited)
//   reminder → people who said "going", plus the instructors
//   cancel   → people who said "going", plus the instructors

const KIND = { theory: 'Theory session', practical: 'Practical session', online: 'Online session' };

export function longDate(iso) {
  return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
export function clock(t) {
  if (!t) return '';
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')}${ap}`;
}

export async function recipients(db, session, kind) {
  const base = `SELECT p.id, p.first_name, p.last_name, p.email FROM people p WHERE p.active = 1 AND p.email IS NOT NULL AND p.email <> ''`;
  const instr = `p.id IN (SELECT person_id FROM session_instructors WHERE session_id = ?1)`;
  let sql;
  if (kind === 'invite') {
    const forLevel = session.level === 'All' ? '1' : session.level === 'Community' ? `p.level IN ('None','Community')` : `p.level = ?2`;
    sql = `${base} AND (${forLevel} OR ${instr}) ORDER BY p.last_name, p.first_name`;
    const stmt = db.prepare(sql);
    return (await (session.level === 'All' || session.level === 'Community' ? stmt.bind(session.id) : stmt.bind(session.id, session.level)).all()).results;
  }
  sql = `${base} AND (p.id IN (SELECT person_id FROM rsvps WHERE session_id = ?1 AND response = 'going') OR ${instr}) ORDER BY p.last_name, p.first_name`;
  return (await db.prepare(sql).bind(session.id).all()).results;
}

function details(s, origin) {
  const when = `${longDate(s.session_date)}${s.start_time ? ' at ' + clock(s.start_time) : ''}`;
  return [
    `${s.title} (${KIND[s.kind] || 'Session'})`,
    `When: ${when}`,
    s.venue ? `Where: ${s.venue}` : null,
    s.link ? `Online link: ${s.link}` : null,
    `Counts for: ${s.hours} hour${s.hours === 1 ? '' : 's'} of training once your attendance is confirmed`,
    s.notes ? `\n${s.notes}` : null,
  ].filter(Boolean).join('\n');
}

const foot = (origin) => `\nTo reply or see everything on offer, sign in at ${origin} and open Training. Questions? Reply to this email. If you'd rather not get session emails, reply and say so.`;

export function sessionEmail(kind, s, person, origin) {
  const hi = `Hi ${person.first_name},\n\n`;
  if (kind === 'invite') {
    return { subject: `Training session: ${s.title}, ${longDate(s.session_date)}`,
      text: `${hi}A training session has been scheduled.\n\n${details(s, origin)}\n\nPlease let us know if you're coming: sign in at ${origin}, open Training and tap Going or Can't make it. It helps us plan.\n${foot(origin)}` };
  }
  if (kind === 'reminder') {
    return { subject: `Reminder: ${s.title}, ${longDate(s.session_date)}`,
      text: `${hi}A reminder that you're down for this training session.\n\n${details(s, origin)}\n\nCan't make it any more? Open Training at ${origin} and change your reply so we can plan.\n${foot(origin)}` };
  }
  return { subject: `Cancelled: ${s.title}, ${longDate(s.session_date)}`,
    text: `${hi}This training session has been cancelled.\n\n${s.title}\nWas: ${longDate(s.session_date)}${s.start_time ? ' at ' + clock(s.start_time) : ''}\n\nNobody earns hours for it. We'll publish a new date if it's rescheduled.\n${foot(origin)}` };
}
