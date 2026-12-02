// GET → every accredited umpire's ongoing-training standing, for the admin chart and table.
// POST { year, title, summary, publish } → adds or updates the rules update for a training year.

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { loadPd } from '../../../src/lib/pd-data.js';
import { text, audit } from '../../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const [people, pd, updates] = await Promise.all([
    db.prepare("SELECT id, first_name, last_name, club, level FROM people WHERE active = 1 AND level <> 'None'").all(),
    loadPd(db, ctx.env),
    db.prepare('SELECT training_year, title, summary, published_at FROM rules_updates ORDER BY training_year DESC').all(),
  ]);
  const rows = people.results.map((p) => {
    const s = (pd.byPerson[p.id] || {}).status || {};
    return {
      id: p.id, name: `${p.first_name} ${p.last_name}`, club: p.club, held: s.held, effective: s.effective,
      phase: s.phase, standing: s.phase === 'accreditation-year' ? 'accreditation-year' : s.standing,
      hours: s.window ? s.window.hours : 0, required: s.window ? s.window.required : 0,
      windowStart: s.window ? s.window.start : null, expiresOn: s.expiresOn,
      checkYears: s.window ? s.window.checkYears : [], checkDone: s.window ? s.window.checkDone : [],
      previousShort: s.previous && !s.previous.met ? Math.max(0, s.previous.required - s.previous.hours) : 0,
    };
  });
  return json({ today: pd.today, people: rows, rulesUpdates: updates.results });
});

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  const year = Number(b.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new HttpError(400, 'Choose a training year.');
  const title = text(b.title, { required: true, max: 120, label: 'A title' });
  const summary = text(b.summary, { max: 4000, label: 'The summary' });
  await db.prepare(
    `INSERT INTO rules_updates (training_year, title, summary, published_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(training_year) DO UPDATE SET title = excluded.title, summary = excluded.summary, published_at = excluded.published_at`
  ).bind(year, title, summary, b.publish ? new Date().toISOString() : null).run();
  await audit(db, admin.id, 'rules-update-save', year, { publish: Boolean(b.publish) });
  return json({ ok: true });
});
