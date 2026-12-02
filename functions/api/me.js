// GET → the signed-in person, their progress and record. 401 when signed out.

import { handle, json, requireUser } from '../../src/lib/http.js';
import { loadPd } from '../../src/lib/pd-data.js';

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const [progress, certs, endorsements, attempts, pd, accs] = await Promise.all([
    db.prepare(
      `SELECT m.level, COUNT(m.id) AS total,
              SUM(CASE WHEN mp.status = 'completed' THEN 1 ELSE 0 END) AS completed
         FROM modules m LEFT JOIN module_progress mp ON mp.module_id = m.id AND mp.person_id = ?
        GROUP BY m.level`
    ).bind(user.id).all(),
    db.prepare(
      `SELECT id, kind, level, title, issued_at, expires_on FROM certificates
        WHERE person_id = ? AND revoked_at IS NULL ORDER BY issued_at DESC`
    ).bind(user.id).all(),
    db.prepare('SELECT code, level, valid_until FROM endorsements WHERE person_id = ?').bind(user.id).all(),
    db.prepare(
      `SELECT exam_id, MAX(passed) AS passed, COUNT(*) AS tries FROM attempts
        WHERE person_id = ? AND submitted_at IS NOT NULL GROUP BY exam_id`
    ).bind(user.id).all(),
    loadPd(db, ctx.env, user.id),
    db.prepare('SELECT level, accredited_on FROM accreditations WHERE person_id = ? ORDER BY accredited_on DESC, id DESC').bind(user.id).all(),
  ]);
  const mine = pd.byPerson[user.id] || {};
  const { tokenHash, session_expires, ...person } = user;
  return json({
    person,
    progress: progress.results,
    certificates: certs.results,
    endorsements: endorsements.results,
    exams: attempts.results,
    accreditations: accs.results,
    pd: mine.status || null,
    pdEntries: (mine.entries || []).slice(0, 50),
    rulesChecks: (mine.checks || []).map((c) => c.training_year),
    today: pd.today,
  });
});
