// Practice questions, marked on the server.
// GET ?module=C-03&n=8  or  ?ids=Q-C001,Q-C002 → questions without answers.
// POST { id, version, order, choice } → { correct, correctIndex, explanation }.

import { handle, json, readJson, requireUser, HttpError } from '../../src/lib/http.js';
import { loadQuestions, loadVersion, forBrowser, orderFor, mark, shuffle, USABLE } from '../../src/lib/questions.js';

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const url = new URL(ctx.request.url);
  const admin = user.roles.includes('admin');
  const statuses = admin ? null : USABLE;
  let list;
  if (url.searchParams.get('ids')) {
    const ids = url.searchParams.get('ids').split(',').map((s) => s.trim()).filter((s) => /^Q-[A-Z0-9]{1,8}$/.test(s)).slice(0, 20);
    if (!ids.length) throw new HttpError(400, 'Choose some questions.');
    list = await loadQuestions(ctx.env.DB, { ids, statuses, usage: ['practice', 'both'] });
    list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  } else {
    const moduleId = url.searchParams.get('module') || '';
    if (!/^[A-Z]-[A-Z0-9]{2,4}$/.test(moduleId)) throw new HttpError(400, 'Choose a module.');
    const n = Math.min(10, Math.max(1, Number(url.searchParams.get('n')) || 8));
    list = shuffle(await loadQuestions(ctx.env.DB, { moduleId, statuses, usage: ['practice', 'both'] })).slice(0, n);
  }
  return json({ questions: list.map((q) => { const order = orderFor(q); return { ...forBrowser(q, order), order }; }) });
});

export const onRequestPost = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  const id = String(b.id || '');
  const meta = await db.prepare('SELECT usage, status FROM questions WHERE id = ?').bind(id).first();
  const admin = user.roles.includes('admin');
  // Practice only marks practice questions, and never one sitting in the person's unfinished exam.
  if (!meta || meta.usage === 'exam' || (!admin && !USABLE.includes(meta.status))) throw new HttpError(404, 'That question was not found.');
  const inExam = await db.prepare(
    'SELECT 1 FROM attempt_items i JOIN attempts a ON a.id = i.attempt_id WHERE a.person_id = ? AND a.submitted_at IS NULL AND i.question_id = ?'
  ).bind(user.id, id).first();
  if (inExam) throw new HttpError(409, 'Finish your exam first.');
  const q = await loadVersion(db, id, Number(b.version));
  if (!q) throw new HttpError(404, 'That question was not found.');
  const order = Array.isArray(b.order) ? b.order.map(Number) : [];
  const valid = order.length === q.options.length && [...order].sort().every((v, i) => v === i);
  const choice = Number(b.choice);
  if (!valid || !Number.isInteger(choice) || choice < 0 || choice >= order.length) throw new HttpError(400, 'Choose an answer.');
  return json(mark(q, order, choice));
});
