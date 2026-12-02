// Content review for admins: modules and questions with their answers, explanations and how they're being answered.
// GET ?level=Community
// POST { action: 'question-status', id, status } | { action: 'module-status', id, status } | { action: 'approve-module', id }

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { loadQuestions } from '../../../src/lib/questions.js';
import { audit } from '../../../src/lib/util.js';

const Q_STATUSES = ['Draft', 'In review', 'Approved', 'Live', 'Retired'];
const M_STATUSES = ['Not started', 'In review', 'Live'];

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const level = new URL(ctx.request.url).searchParams.get('level') || 'Community';
  const [modules, qs, stats] = await Promise.all([
    db.prepare('SELECT id, title, status, pd_hours, endorsement FROM modules WHERE level = ? ORDER BY sort_order').bind(level).all(),
    loadQuestions(db, { level, statuses: null }),
    db.prepare(`SELECT i.question_id, COUNT(*) AS answered, SUM(i.correct) AS correct FROM attempt_items i JOIN attempts a ON a.id = i.attempt_id
                 WHERE i.answer_given_json IS NOT NULL AND a.preview = 0 GROUP BY i.question_id`).all(),
  ]);
  const st = Object.fromEntries(stats.results.map((s) => [s.question_id, s]));
  return json({
    modules: modules.results,
    questions: qs.sort((a, b) => a.id.localeCompare(b.id)).map((q) => ({
      id: q.id, module: q.module_id, difficulty: q.difficulty, strand: q.strand, scope: q.scope, rules: q.rules, status: q.status, topic: q.topic, usage: q.usage, group: q.point_group, upTo: q.max_level,
      version: q.version, stem: q.stem, options: q.options, answer: q.answer[0], explanation: q.explanation,
      answered: st[q.id] ? st[q.id].answered : 0, correct: st[q.id] ? st[q.id].correct : 0,
    })),
  });
});

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  if (b.action === 'question-status') {
    if (!Q_STATUSES.includes(b.status)) throw new HttpError(400, 'Choose a status.');
    const r = await db.prepare("UPDATE questions SET status = ? WHERE id = ?").bind(b.status, String(b.id)).run();
    if (!r.meta.changes) throw new HttpError(404, 'That question was not found.');
    if (b.status === 'Approved') await db.prepare("UPDATE question_versions SET reviewed_by = ?, approved_at = ? WHERE question_id = ? AND version = (SELECT current_version FROM questions WHERE id = ?)")
      .bind(`${admin.first_name} ${admin.last_name}`, new Date().toISOString(), String(b.id), String(b.id)).run();
    await audit(db, admin.id, 'question-status', b.id, { status: b.status });
  } else if (b.action === 'question-meta') {
    const d = Number(b.difficulty);
    if (!['practice', 'exam', 'both'].includes(b.usage)) throw new HttpError(400, 'Choose practice, exam or both.');
    if (!(Number.isInteger(d) && d >= 1 && d <= 4)) throw new HttpError(400, 'Difficulty is 1 to 4.');
    const topic = String(b.topic || '').trim().slice(0, 80) || null;
    const group = String(b.group || '').trim().slice(0, 60) || null;
    const upTo = b.upTo || null;
    if (upTo && !['Community', 'Association', 'State', 'National'].includes(upTo)) throw new HttpError(400, 'Choose a level.');
    const r = await db.prepare('UPDATE questions SET topic = ?, usage = ?, difficulty = ?, point_group = ?, max_level = ? WHERE id = ?').bind(topic, b.usage, d, group, upTo, String(b.id)).run();
    if (!r.meta.changes) throw new HttpError(404, 'That question was not found.');
    await audit(db, admin.id, 'question-meta', b.id, { topic, usage: b.usage, difficulty: d, group });
  } else if (b.action === 'module-status') {
    if (!M_STATUSES.includes(b.status)) throw new HttpError(400, 'Choose a status.');
    const r = await db.prepare('UPDATE modules SET status = ? WHERE id = ?').bind(b.status, String(b.id)).run();
    if (!r.meta.changes) throw new HttpError(404, 'That module was not found.');
    await audit(db, admin.id, 'module-status', b.id, { status: b.status });
  } else if (b.action === 'approve-module') {
    const who = `${admin.first_name} ${admin.last_name}`;
    const now = new Date().toISOString();
    const ids = (await db.prepare("SELECT id FROM questions WHERE module_id = ? AND status IN ('Draft','In review')").bind(String(b.id)).all()).results.map((r) => r.id);
    if (ids.length) await db.batch(ids.flatMap((id) => [
      db.prepare("UPDATE questions SET status = 'Approved' WHERE id = ?").bind(id),
      db.prepare('UPDATE question_versions SET reviewed_by = ?, approved_at = ? WHERE question_id = ? AND version = (SELECT current_version FROM questions WHERE id = ?)').bind(who, now, id, id),
    ]));
    await audit(db, admin.id, 'approve-module-questions', b.id, { count: ids.length });
    return json({ ok: true, approved: ids.length });
  } else {
    throw new HttpError(400, 'Unknown action.');
  }
  return json({ ok: true });
});
