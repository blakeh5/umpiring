// Loads what the ongoing-training rules need from the database and works out each person's standing.
import { pdStatus, LEVELS, rank } from './pd.js';

// Today's date in Adelaide. Local testing can pin it with TODAY.
export function today(env) {
  if (env && env.DEV_MODE === '1' && env.TODAY) return env.TODAY;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(new Date());
}

// Every hour an umpire has earned, from all sources, newest first.
const ENTRIES_SQL = `
  SELECT a.person_id, s.session_date AS date, s.hours AS hours, 'session' AS kind, s.title AS label, s.id AS ref, NULL AS entry_id
    FROM attendance a JOIN training_sessions s ON s.id = a.session_id
   WHERE s.status = 'published'
     AND NOT EXISTS (SELECT 1 FROM session_instructors i WHERE i.session_id = a.session_id AND i.person_id = a.person_id)
  UNION ALL
  SELECT i.person_id, s.session_date, s.hours * 2, 'instructor', s.title, s.id, NULL
    FROM session_instructors i JOIN training_sessions s ON s.id = i.session_id
   WHERE s.status = 'published' AND s.session_date <= ?1
  UNION ALL
  SELECT person_id, entry_date, hours, kind, description, ref, id FROM pd_entries`;

export async function loadPd(db, env, personId = null) {
  const on = today(env);
  const where = personId === null ? '' : ' WHERE person_id = ?2';
  const bind = (sql) => (personId === null ? db.prepare(sql).bind(on) : db.prepare(sql).bind(on, personId));
  const [accs, people, entries, checks, updates] = await Promise.all([
    bind(`SELECT person_id, level, accredited_on FROM accreditations WHERE ?1 IS NOT NULL${personId === null ? '' : ' AND person_id = ?2'}`).all(),
    bind(`SELECT id AS person_id, window_start FROM people WHERE ?1 IS NOT NULL${personId === null ? '' : ' AND id = ?2'}`).all(),
    bind(`SELECT * FROM (${ENTRIES_SQL})${where} ORDER BY date DESC`).all(),
    bind(`SELECT person_id, training_year, passed_on, source FROM rules_checks WHERE ?1 IS NOT NULL${personId === null ? '' : ' AND person_id = ?2'}`).all(),
    db.prepare('SELECT training_year FROM rules_updates WHERE published_at IS NOT NULL').all(),
  ]);
  const group = (rows) => rows.reduce((m, r) => ((m[r.person_id] ||= []).push(r), m), {});
  const A = group(accs.results), E = group(entries.results), C = group(checks.results);
  const updateYears = updates.results.map((r) => r.training_year);
  const out = {};
  for (const p of people.results) {
    const status = pdStatus({
      accreditations: A[p.person_id] || [],
      windowStart: p.window_start,
      entries: E[p.person_id] || [],
      checks: (C[p.person_id] || []).map((c) => c.training_year),
      updateYears,
      today: on,
    });
    out[p.person_id] = { status, entries: E[p.person_id] || [], checks: C[p.person_id] || [] };
  }
  return { today: on, updateYears, byPerson: out };
}

// Keeps people.level / accredited_on in step with the accreditation history.
export async function syncLevel(db, personId) {
  const rows = (await db.prepare('SELECT level, accredited_on FROM accreditations WHERE person_id = ?').bind(personId).all()).results;
  const top = rows.reduce((b, r) => (rank(r.level) > rank(b) ? r.level : b), null);
  const dates = rows.map((r) => r.accredited_on).filter(Boolean).sort();
  await db.prepare("UPDATE people SET level = ?, accredited_on = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
    .bind(top || 'None', dates[dates.length - 1] || null, personId).run();
}

export { LEVELS };
