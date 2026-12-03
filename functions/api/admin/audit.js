// GET ?before=ID&group=people|sessions|content|exams|signin|all&q=text → a page of the activity log (admin only), newest first,
// plus a count per day for the last 14 days. Sign-ins are left out unless asked for: they'd bury everything else.

import { handle, json, requireRole } from '../../../src/lib/http.js';
import { today } from '../../../src/lib/pd-data.js';

const GROUPS = {
  people: ['person-%', 'accreditation-%', 'hours-%', 'welcome-email', 'roster-%', 'rules-%'],
  sessions: ['session-%', 'attendance-%'],
  content: ['module-%', 'question-%', 'approve-%', 'blueprint-%'],
  exams: ['exam-%', 'certificate-%', 'problem-%', 'survey-%'],
  data: ['export-%'],
  signin: ['sign-in'],
};
const PAGE = 40;

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const u = new URL(ctx.request.url);
  const group = u.searchParams.get('group') || 'all';
  const before = Number(u.searchParams.get('before')) || 0;
  const q = (u.searchParams.get('q') || '').trim().slice(0, 60).toLowerCase();
  const where = []; const bind = [];
  if (group === 'all') { where.push("a.action <> 'sign-in'"); }
  else if (GROUPS[group]) { where.push(`(${GROUPS[group].map((p) => { bind.push(p); return 'a.action LIKE ?'; }).join(' OR ')})`); }
  if (before) { where.push('a.id < ?'); bind.push(before); }
  if (q) { where.push("(LOWER(a.action) LIKE ? OR LOWER(COALESCE(p.first_name || ' ' || p.last_name, '')) LIKE ?)"); bind.push(`%${q}%`, `%${q}%`); }
  const rows = (await db.prepare(
    `SELECT a.id, a.created_at, a.action, a.target, a.detail_json, p.first_name || ' ' || p.last_name AS actor
       FROM audit_log a LEFT JOIN people p ON p.id = a.actor_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${PAGE + 1}`).bind(...bind).all()).results;
  const more = rows.length > PAGE; if (more) rows.pop();

  // Put names to the numbers: people actions point at a person, session actions at a session.
  const ids = (re) => [...new Set(rows.filter((r) => re.test(r.action) && /^\d+$/.test(r.target || '')).map((r) => Number(r.target)))];
  const pids = ids(/^(person-|accreditation-|hours-|welcome-email|rules-check)/), sids = ids(/^(session-|attendance-)/);
  const [pn, sn] = await Promise.all([
    pids.length ? db.prepare(`SELECT id, first_name || ' ' || last_name AS n FROM people WHERE id IN (${pids.map(() => '?').join(',')})`).bind(...pids).all() : { results: [] },
    sids.length ? db.prepare(`SELECT id, title AS n FROM training_sessions WHERE id IN (${sids.map(() => '?').join(',')})`).bind(...sids).all() : { results: [] },
  ]);
  const pmap = new Map(pn.results.map((r) => [String(r.id), r.n])), smap = new Map(sn.results.map((r) => [String(r.id), r.n]));
  const events = rows.map((r) => {
    let detail = null; try { detail = r.detail_json ? JSON.parse(r.detail_json) : null; } catch { /* ignore */ }
    const named = /^(session-|attendance-)/.test(r.action) ? smap.get(r.target) : pmap.get(r.target);
    return { id: r.id, at: r.created_at, action: r.action, actor: r.actor, target: r.target, targetName: named || null, detail };
  });

  const on = today(ctx.env), d0 = new Date(on + 'T00:00:00Z'); d0.setUTCDate(d0.getUTCDate() - 13);
  const perDay = (await db.prepare(
    `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM audit_log WHERE action <> 'sign-in' AND created_at >= ? GROUP BY day`).bind(d0.toISOString().slice(0, 10)).all()).results;
  return json({ events, more, perDay, today: on });
});
