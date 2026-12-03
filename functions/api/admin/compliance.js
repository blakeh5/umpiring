// GET → every accredited umpire's ongoing-training standing, for the admin chart and table.
// POST { year, title, summary, publish } → adds or updates the rules update for a training year.

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { complianceRows } from '../../../src/lib/compliance.js';
import { text, audit } from '../../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const [{ rows, today }, updates] = await Promise.all([
    complianceRows(db, ctx.env),
    db.prepare('SELECT training_year, title, summary, published_at FROM rules_updates ORDER BY training_year DESC').all(),
  ]);
  return json({ today, people: rows, rulesUpdates: updates.results });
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
