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
const LEVEL_ORDER = ['Community', 'Association', 'State', 'National'];
export async function loadQuestions(db, { ids = null, moduleId = null, level = null, scopes = null, statuses = USABLE, usage = null, difficulties = null, forLevel = null } = {}) {
  const where = [];
  const bind = [];
  // forLevel: leave out questions limited to lower levels (max_level), e.g. Community-only simplifications.
  if (forLevel) {
    const ok = LEVEL_ORDER.slice(LEVEL_ORDER.indexOf(forLevel));
    where.push(`(q.max_level IS NULL OR q.max_level IN (${ok.map(() => '?').join(',')}))`); bind.push(...ok);
  }
  if (usage) { where.push(`q.usage IN (${usage.map(() => '?').join(',')})`); bind.push(...usage); }
  if (difficulties) { where.push(`q.difficulty IN (${difficulties.map(() => '?').join(',')})`); bind.push(...difficulties); }
  if (ids) { where.push(`q.id IN (${ids.map(() => '?').join(',')})`); bind.push(...ids); }
  if (moduleId) { where.push('q.module_id = ?'); bind.push(moduleId); }
  if (level) { where.push('q.level = ?'); bind.push(level); }
  if (scopes) { where.push(`q.scope IN (${scopes.map(() => '?').join(',')})`); bind.push(...scopes); }
  if (statuses) { where.push(`q.status IN (${statuses.map(() => '?').join(',')})`); bind.push(...statuses); }
  const sql = `SELECT q.id, q.module_id, q.level, q.difficulty, q.type, q.strand, q.scope, q.rules, q.status, q.topic, q.usage, q.point_group, q.max_level,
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
// In an exam the browser gets even less: no question number or version, so nothing can be looked up elsewhere.
export function forExam(q, order) {
  return { module: q.module_id, type: q.type, stem: q.stem, options: order.map((i) => q.options[i]) };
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

/* ---------- exam papers from a blueprint ---------- */

// Splits n across difficulties by percentage, rounding so the counts add up to n.
export function mixCounts(mix, n) {
  const keys = Object.keys(mix).map(Number).filter((d) => mix[d] > 0).sort();
  const total = keys.reduce((a, d) => a + Number(mix[d]), 0) || 1;
  const raw = keys.map((d) => ({ d, exact: (n * mix[d]) / total }));
  raw.forEach((r) => (r.n = Math.floor(r.exact)));
  let left = n - raw.reduce((a, r) => a + r.n, 0);
  raw.sort((a, b) => (b.exact - b.n) - (a.exact - a.n)).forEach((r) => { if (left > 0) { r.n++; left--; } });
  return Object.fromEntries(raw.map((r) => [r.d, r.n]));
}

// Builds one paper. Every pool gets exactly its draws; across the paper, difficulties follow the mix
// as closely as the bank allows; questions this person hasn't seen in an exam come first, then the ones
// seen longest ago; never two questions from the same point group.
// pools: [{ name, topics: [...], draws }]   seen: Map(question_id → last served ISO time)
export function buildPaper({ questions, pools, mix, seen = new Map() }) {
  const n = pools.reduce((a, p) => a + p.draws, 0);
  const inPool = pools.map((p) => questions.filter((q) => p.topics.includes(q.topic)));
  const target = mixCounts(mix, n);
  const diffs = [1, 2, 3, 4];
  const avail = inPool.map((list) => Object.fromEntries(diffs.map((d) => [d, list.filter((q) => q.difficulty === d).length])));

  // 1. Give each slot a difficulty: scarcest difficulties first, into pools that can supply them.
  const slots = shuffle(pools.flatMap((p, i) => Array.from({ length: p.draws }, () => ({ pool: i, d: null }))));
  const used = pools.map(() => ({ 1: 0, 2: 0, 3: 0, 4: 0 }));
  const tokens = Object.entries(target).flatMap(([d, c]) => Array(c).fill(Number(d)))
    .sort((a, b) => inPool.reduce((s, _, i) => s + avail[i][a], 0) - inPool.reduce((s, _, i) => s + avail[i][b], 0));
  for (const d of tokens) {
    const open = slots.filter((s) => s.d === null && avail[s.pool][d] > used[s.pool][d]);
    if (!open.length) continue;
    const s = open[randomInt(open.length)];
    s.d = d; used[s.pool][d]++;
  }
  // 2. Fill each slot, falling back to the nearest difficulty when a pool runs dry.
  const taken = new Set(), groups = new Set(), out = [];
  const order = (list) => {
    const fresh = shuffle(list.filter((q) => !seen.has(q.id)));
    const old = shuffle(list.filter((q) => seen.has(q.id))).sort((a, b) => (seen.get(a.id) < seen.get(b.id) ? -1 : 1));
    return fresh.concat(old);
  };
  for (const s of slots) {
    const want = s.d ?? (Object.keys(target).map(Number)[0] || 1);
    const tries = diffs.slice().sort((a, b) => Math.abs(a - want) - Math.abs(b - want) || a - b);
    // Unseen at the nearest difficulty beats a repeat at the exact one: avoiding repeats comes first.
    let pick = null;
    const free = (q) => !taken.has(q.id) && !(q.point_group && groups.has(q.point_group));
    for (const pass of [(q) => !seen.has(q.id), () => true]) {
      for (const d of tries) {
        pick = order(inPool[s.pool].filter((q) => q.difficulty === d && free(q) && pass(q)))[0];
        if (pick) break;
      }
      if (pick) break;
    }
    if (!pick) return { ok: false, short: pools[s.pool].name, paper: out };
    taken.add(pick.id);
    if (pick.point_group) groups.add(pick.point_group);
    out.push(pick);
  }
  return { ok: true, paper: shuffle(out), target };
}

// The exam's blueprint: topic pools with draws, and a difficulty mix. Without pools, one pool covers every topic.
export async function loadBlueprint(db, exam) {
  const mix = exam.mix_json ? JSON.parse(exam.mix_json) : { 1: 25, 2: 25, 3: 25, 4: 25 };
  const rows = (await db.prepare('SELECT position, name, topics_json, draws FROM exam_pools WHERE exam_id = ? ORDER BY position').bind(exam.id).all()).results;
  const pools = rows.map((r) => ({ position: r.position, name: r.name, topics: JSON.parse(r.topics_json), draws: r.draws }));
  return { mix, pools };
}
// Difficulties an exam may draw: the mix, plus one either side as a fallback when a pool runs dry.
export function difficultyRange(mix) {
  const ks = Object.keys(mix).map(Number).filter((d) => mix[d] > 0);
  const lo = Math.max(1, Math.min(...ks) - 1), hi = Math.min(4, Math.max(...ks) + 1);
  return [1, 2, 3, 4].filter((d) => d >= lo && d <= hi);
}
