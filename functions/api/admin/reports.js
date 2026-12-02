// GET → problem reports, open first. POST { id, resolved } → marks one resolved or reopens it.
import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { audit } from '../../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const res = await ctx.env.DB.prepare(
    `SELECT r.id, r.kind, r.ref, r.version, r.page, r.message, r.created_at, r.resolved_at, p.first_name || ' ' || p.last_name AS reporter
       FROM problem_reports r LEFT JOIN people p ON p.id = r.person_id
      ORDER BY r.resolved_at IS NOT NULL, r.created_at DESC LIMIT 200`
  ).all();
  return json({ reports: res.results });
});

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const b = await readJson(ctx.request);
  const r = await ctx.env.DB.prepare('UPDATE problem_reports SET resolved_at = ?, resolved_by = ? WHERE id = ?')
    .bind(b.resolved ? new Date().toISOString() : null, b.resolved ? admin.id : null, Number(b.id)).run();
  if (!r.meta.changes) throw new HttpError(404, 'That report was not found.');
  await audit(ctx.env.DB, admin.id, b.resolved ? 'report-resolve' : 'report-reopen', b.id, null);
  return json({ ok: true });
});
