// Question bank helpers shared by practice quizzes and exams. Correct answers never leave the server
// until the person has answered.

export const USABLE = ['Approved', 'Live'];

export function randomInt(n) {
  const max = 4294967296 - (4294967296 % n);
  const a = new Uint32Array(1);
  do crypto.getRandomValues(a);
  while (a[0] >= max);
  return a[0] % n;
}
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Loads questions at their current version. statuses = null loads every status (admin preview).
export async function loadQuestions(db, { ids = null, moduleId = null, level = null, scopes = null, statuses = USABLE } = {}) {
  const where = [];
  const bind = [];
  if (ids) { where.push(`q.id IN (${ids.map(() => '?').join(',')})`); bind.push(...ids); }
  if (moduleId) { where.push('q.module_id = ?'); bind.push(moduleId); }
  if (level) { where.push('q.level = ?'); bind.push(level); }
  if (scopes) { where.push(`q.scope IN (${scopes.map(() => '?').join(',')})`); bind.push(...scopes); }
  if (statuses) { where.push(`q.status IN (${statuses.map(() => '?').join(',')})`); bind.push(...statuses); }
  const sql = `SELECT q.id, q.module_id, q.level, q.difficulty, q.type, q.strand, q.scope, q.rules, q.status,
                      v.version, v.stem, v.options_json, v.answer_json, v.explanation
                 FROM questions q JOIN question_versions v ON v.question_id = q.id AND v.version = q.current_version
                ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
  const res = await db.prepare(sql).bind(...bind).all();
  return res.results.map((r) => ({ ...r, options: JSON.parse(r.options_json), answer: JSON.parse(r.answer_json) }));
}

export async function loadVersion(db, id, version) {
  const r = await db.prepare(
    'SELECT question_id AS id, version, options_json, answer_json, explanation FROM question_versions WHERE question_id = ? AND version = ?'
  ).bind(id, version).first();
  return r ? { ...r, options: JSON.parse(r.options_json), answer: JSON.parse(r.answer_json) } : null;
}

// What the browser sees: the stem and options in a shuffled order, no answer.
export function forBrowser(q, order) {
  return { id: q.id, version: q.version, module: q.module_id, type: q.type, stem: q.stem, options: order.map((i) => q.options[i]) };
}
// True/false keeps its order; other questions are shuffled.
export const orderFor = (q) => (q.type === 'tf' ? q.options.map((_, i) => i) : shuffle(q.options.map((_, i) => i)));

// Marks a choice made against a shown order. Returns where the right answer sits in that order.
export function mark(q, order, choice) {
  const picked = order[choice];
  const correctShown = order.indexOf(q.answer[0]);
  return { correct: picked === q.answer[0], correctIndex: correctShown, explanation: q.explanation };
}

// Picks n questions spread across modules: a random one from each module in turn.
export function spread(pool, n) {
  const byModule = new Map();
  for (const q of shuffle(pool)) {
    if (!byModule.has(q.module_id)) byModule.set(q.module_id, []);
    byModule.get(q.module_id).push(q);
  }
  const groups = shuffle([...byModule.values()]);
  const out = [];
  while (out.length < n && groups.some((g) => g.length)) {
    for (const g of groups) if (g.length && out.length < n) out.push(g.pop());
  }
  return shuffle(out);
}
