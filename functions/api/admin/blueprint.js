// Exam blueprints (admins).
// GET ?exam=community-check → every exam, this one's mix and pools, and how well the bank covers each pool.
// POST { examId, mix: { "1": 15, "2": 75, ... }, pools: [{ name, topics: [...], draws }] } → saves it.

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { loadQuestions, USABLE, loadBlueprint, difficultyRange } from '../../../src/lib/questions.js';
import { text, audit } from '../../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const id = new URL(ctx.request.url).searchParams.get('exam') || 'community-check';
  const exams = (await db.prepare('SELECT id, title, level, question_count, pass_mark FROM exams ORDER BY rowid').all()).results;
  const exam = await db.prepare('SELECT * FROM exams WHERE id = ?').bind(id).first();
  if (!exam) throw new HttpError(404, 'That exam was not found.');
  const bp = await loadBlueprint(db, exam);
  const all = await loadQuestions(db, { statuses: null });
  const range = difficultyRange(bp.mix);
  const LV = ['Community', 'Association', 'State', 'National'];
  const forExam = all.filter((q) => q.usage !== 'practice' && q.status !== 'Retired' && range.includes(q.difficulty) && (!q.max_level || LV.indexOf(q.max_level) >= LV.indexOf(exam.level)));
  const topics = [...new Set(all.map((q) => q.topic).filter(Boolean))].sort();
  const cover = (topicsIn) => {
    const inPool = forExam.filter((q) => topicsIn.includes(q.topic));
    const approved = inPool.filter((q) => USABLE.includes(q.status));
    const byDiff = Object.fromEntries([1, 2, 3, 4].map((d) => [d, approved.filter((q) => q.difficulty === d).length]));
    return { approved: approved.length, inReview: inPool.length - approved.length, byDiff };
  };
  return json({
    exams, exam: { id: exam.id, title: exam.title, level: exam.level, questionCount: exam.question_count, passMark: exam.pass_mark },
    mix: bp.mix, range,
    pools: bp.pools.map((p) => ({ ...p, cover: cover(p.topics) })),
    topics: topics.map((t) => ({ name: t, ...cover([t]) })),
  });
});

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const b = await readJson(ctx.request, 32 * 1024);
  const exam = await db.prepare('SELECT id FROM exams WHERE id = ?').bind(String(b.examId || '')).first();
  if (!exam) throw new HttpError(404, 'That exam was not found.');
  const mix = {};
  for (const d of ['1', '2', '3', '4']) {
    const v = Number((b.mix || {})[d] || 0);
    if (!Number.isInteger(v) || v < 0 || v > 100) throw new HttpError(400, 'Each difficulty share should be a whole percentage.');
    if (v) mix[d] = v;
  }
  if (Object.values(mix).reduce((a, v) => a + v, 0) !== 100) throw new HttpError(400, 'The difficulty mix must add up to 100%.');
  const pools = (b.pools || []).map((p, i) => ({
    name: text(p.name, { required: true, max: 80, label: `Pool ${i + 1}'s name` }),
    topics: [...new Set((p.topics || []).map(String))].slice(0, 30),
    draws: Number(p.draws),
  }));
  if (!pools.length || pools.length > 30) throw new HttpError(400, 'Add at least one pool.');
  pools.forEach((p) => {
    if (!p.topics.length) throw new HttpError(400, `Choose at least one topic for "${p.name}".`);
    if (!(Number.isInteger(p.draws) && p.draws > 0 && p.draws <= 100)) throw new HttpError(400, `"${p.name}" needs a whole number of questions.`);
  });
  const used = pools.flatMap((p) => p.topics);
  if (new Set(used).size !== used.length) throw new HttpError(400, 'A topic can only be in one pool.');
  const total = pools.reduce((a, p) => a + p.draws, 0);
  if (total > 200) throw new HttpError(400, 'That is more than 200 questions.');
  await db.batch([
    db.prepare('DELETE FROM exam_pools WHERE exam_id = ?').bind(exam.id),
    ...pools.map((p, i) => db.prepare('INSERT INTO exam_pools (exam_id, position, name, topics_json, draws) VALUES (?, ?, ?, ?, ?)').bind(exam.id, i + 1, p.name, JSON.stringify(p.topics), p.draws)),
    db.prepare('UPDATE exams SET mix_json = ?, question_count = ? WHERE id = ?').bind(JSON.stringify(mix), total, exam.id),
  ]);
  await audit(db, admin.id, 'blueprint-save', exam.id, { mix, pools: pools.map((p) => [p.name, p.draws]) });
  return json({ ok: true, questionCount: total });
});
