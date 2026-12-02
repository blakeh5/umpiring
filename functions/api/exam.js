// Online exams, marked on the server. Each candidate gets their own random paper; answers lock as they're given.
// GET ?id=community-check → whether you can sit it, and your attempts.
// GET ?attempt=ID → resume an attempt.
// POST { action: 'start', examId } | { action: 'answer', attemptId, position, choice } | { action: 'submit', attemptId }

import { handle, json, readJson, requireUser, HttpError } from '../../src/lib/http.js';
import { loadQuestions, loadVersion, forExam, orderFor, mark, buildPaper, loadBlueprint, difficultyRange } from '../../src/lib/questions.js';
import { sendEmail } from '../../src/lib/mail.js';
import { randomToken, randomCertCode } from '../../src/lib/crypto.js';
import { loadPd, syncLevel, today } from '../../src/lib/pd-data.js';
import { rank } from '../../src/lib/pd.js';

async function getExam(db, id) {
  const e = await db.prepare('SELECT * FROM exams WHERE id = ?').bind(String(id || '')).first();
  if (!e) throw new HttpError(404, 'That exam was not found.');
  return e;
}
const scopesFor = (exam, user) => (exam.scope === 'core+state' ? ['core', user.state] : [exam.scope]);

async function examQuestions(db, exam, user, bp, statuses) {
  const opts = { scopes: scopesFor(exam, user), usage: ['exam', 'both'], difficulties: difficultyRange(bp.mix), forLevel: exam.level };
  if (statuses !== undefined) opts.statuses = statuses;
  const qs = await loadQuestions(db, opts);
  if (bp.pools.length) return qs;
  return qs.map((q) => ({ ...q, topic: q.topic || 'All' }));
}
const poolsOrAll = (bp, exam, qs) => (bp.pools.length ? bp.pools : [{ name: 'All', topics: [...new Set(qs.map((q) => q.topic))], draws: exam.question_count }]);
async function seenBy(db, personId) {
  const rows = (await db.prepare(
    'SELECT i.question_id, MAX(a.started_at) AS last FROM attempt_items i JOIN attempts a ON a.id = i.attempt_id WHERE a.person_id = ? GROUP BY i.question_id'
  ).bind(personId).all()).results;
  return new Map(rows.map((r) => [r.question_id, r.last]));
}

// Which modules must be completed first: the level's core modules, plus the person's state endorsement.
async function readiness(db, exam, user) {
  const mods = (await db.prepare(
    `SELECT m.id, m.title, m.status, COALESCE(mp.status, 'not started') AS my_status FROM modules m
       LEFT JOIN module_progress mp ON mp.module_id = m.id AND mp.person_id = ?
      WHERE m.level = ? AND (m.endorsement IS NULL OR m.endorsement = ?) ORDER BY m.sort_order`
  ).bind(user.id, exam.level, user.state).all()).results;
  const todo = mods.filter((m) => m.my_status !== 'completed');
  const bp = await loadBlueprint(db, exam);
  const qs = await examQuestions(db, exam, user, bp);
  const trial = buildPaper({ questions: qs, pools: poolsOrAll(bp, exam, qs), mix: bp.mix });
  return { modules: mods, todo, open: trial.ok, bp, qs };
}

async function attemptView(db, attempt) {
  // One read for the whole paper, at the versions actually sat.
  const rows = (await db.prepare(
    `SELECT i.position, i.option_order_json, i.answer_given_json, v.stem, v.options_json, v.answer_json, v.explanation, q.module_id, q.type
       FROM attempt_items i JOIN question_versions v ON v.question_id = i.question_id AND v.version = i.version
       JOIN questions q ON q.id = i.question_id
      WHERE i.attempt_id = ? ORDER BY i.position`
  ).bind(attempt.id).all()).results;
  const out = rows.map((r) => {
    const q = { module_id: r.module_id, type: r.type, stem: r.stem, options: JSON.parse(r.options_json), answer: JSON.parse(r.answer_json), explanation: r.explanation };
    const order = JSON.parse(r.option_order_json);
    const row = { position: r.position, ...forExam(q, order) };
    if (r.answer_given_json !== null) {
      const choice = JSON.parse(r.answer_given_json);
      Object.assign(row, { choice, ...mark(q, order, choice) });
    }
    return row;
  });
  return { id: attempt.id, examId: attempt.exam_id, startedAt: attempt.started_at, submittedAt: attempt.submitted_at,
    score: attempt.score, passed: attempt.passed, preview: !!attempt.preview, items: out };
}

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const url = new URL(ctx.request.url);
  if (url.searchParams.get('attempt')) {
    const a = await db.prepare('SELECT * FROM attempts WHERE id = ? AND person_id = ?').bind(url.searchParams.get('attempt'), user.id).first();
    if (!a) throw new HttpError(404, 'That attempt was not found.');
    const view = await attemptView(db, a);
    const cert = await db.prepare('SELECT id, title FROM certificates WHERE attempt_id = ?').bind(a.id).first();
    return json({ attempt: view, certificate: cert || null });
  }
  const exam = await getExam(db, url.searchParams.get('id'));
  const r = await readiness(db, exam, user);
  const attempts = (await db.prepare(
    'SELECT id, started_at, submitted_at, score, passed, preview FROM attempts WHERE person_id = ? AND exam_id = ? ORDER BY started_at DESC'
  ).bind(user.id, exam.id).all()).results;
  return json({
    exam: { id: exam.id, title: exam.title, level: exam.level, questions: exam.question_count, passMark: exam.pass_mark, openBook: !!exam.open_book, timeLimit: exam.time_limit_min },
    modules: r.modules.map(({ id, title, my_status, status }) => ({ id, title, my_status, status })),
    ready: r.todo.length === 0, open: r.open,
    canPreview: user.roles.includes('admin'),
    attempts,
  });
});

export const onRequestPost = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);

  if (b.action === 'start') {
    const exam = await getExam(db, b.examId);
    const open = await db.prepare('SELECT * FROM attempts WHERE person_id = ? AND exam_id = ? AND submitted_at IS NULL ORDER BY started_at DESC').bind(user.id, exam.id).first();
    if (open) return json({ attempt: await attemptView(db, open) });
    const admin = user.roles.includes('admin');
    const r = await readiness(db, exam, user);
    let preview = 0;
    let pool = r.qs;
    if (!r.todo.length && r.open) {
      // Candidate is ready and the bank is open.
    } else if (admin) {
      preview = 1; // admins can try any exam, including questions still in review; nothing is awarded
      pool = await examQuestions(db, exam, user, r.bp, null);
    } else if (r.todo.length) {
      throw new HttpError(409, `Finish these modules first: ${r.todo.map((m) => m.id).join(', ')}.`);
    } else {
      throw new HttpError(409, "The check isn't open yet. It opens once its questions have been approved.");
    }
    if (!preview && exam.resit_wait_days) {
      const last = await db.prepare('SELECT submitted_at FROM attempts WHERE person_id = ? AND exam_id = ? AND submitted_at IS NOT NULL AND preview = 0 ORDER BY submitted_at DESC').bind(user.id, exam.id).first();
      if (last && Date.parse(last.submitted_at) + exam.resit_wait_days * 86400000 > Date.now()) throw new HttpError(409, `You can sit this again ${exam.resit_wait_days} days after your last attempt.`);
    }
    const built = buildPaper({ questions: pool, pools: poolsOrAll(r.bp, exam, pool), mix: r.bp.mix, seen: await seenBy(db, user.id) });
    if (!built.ok) throw new HttpError(409, `There aren't enough questions for this exam yet (${built.short}).`);
    const picked = built.paper;
    const id = randomToken(12);
    await db.batch([
      db.prepare('INSERT INTO attempts (id, person_id, exam_id, started_at, preview) VALUES (?, ?, ?, ?, ?)').bind(id, user.id, exam.id, new Date().toISOString(), preview),
      ...picked.map((q, i) => db.prepare('INSERT INTO attempt_items (attempt_id, position, question_id, version, option_order_json) VALUES (?, ?, ?, ?, ?)')
        .bind(id, i + 1, q.id, q.version, JSON.stringify(orderFor(q)))),
    ]);
    const a = await db.prepare('SELECT * FROM attempts WHERE id = ?').bind(id).first();
    return json({ attempt: await attemptView(db, a) });
  }

  const a = await db.prepare('SELECT * FROM attempts WHERE id = ? AND person_id = ?').bind(String(b.attemptId || ''), user.id).first();
  if (!a) throw new HttpError(404, 'That attempt was not found.');
  if (a.submitted_at) throw new HttpError(409, 'That attempt has already been submitted.');

  if (b.action === 'answer') {
    const pos = Number(b.position);
    const it = await db.prepare('SELECT * FROM attempt_items WHERE attempt_id = ? AND position = ?').bind(a.id, pos).first();
    if (!it) throw new HttpError(404, 'That question was not found.');
    if (it.answer_given_json !== null) throw new HttpError(409, "You've already answered that question.");
    const order = JSON.parse(it.option_order_json);
    const choice = Number(b.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= order.length) throw new HttpError(400, 'Choose an answer.');
    const q = await loadVersion(db, it.question_id, it.version);
    const result = mark(q, order, choice);
    // Only the first answer counts: the WHERE stops a second submission racing the first.
    const w = await db.prepare('UPDATE attempt_items SET answer_given_json = ?, correct = ?, answered_at = ? WHERE attempt_id = ? AND position = ? AND answer_given_json IS NULL')
      .bind(JSON.stringify(choice), result.correct ? 1 : 0, new Date().toISOString(), a.id, pos).run();
    if (!w.meta.changes) throw new HttpError(409, "You've already answered that question.");
    return json(result);
  }

  if (b.action === 'submit') {
    const exam = await getExam(db, a.exam_id);
    const s = await db.prepare('SELECT COUNT(*) AS n, SUM(answer_given_json IS NOT NULL) AS answered, SUM(correct) AS n_right FROM attempt_items WHERE attempt_id = ?').bind(a.id).first();
    if (s.answered < s.n) throw new HttpError(400, `Answer every question first: ${s.n - s.answered} to go.`);
    const score = s.n_right / s.n;
    const passed = score + 1e-9 >= exam.pass_mark ? 1 : 0;
    const now = new Date().toISOString();
    const done = await db.prepare('UPDATE attempts SET submitted_at = ?, score = ?, passed = ? WHERE id = ? AND submitted_at IS NULL').bind(now, score, passed, a.id).run();
    if (!done.meta.changes) throw new HttpError(409, 'That attempt has already been submitted.');
    let certificate = null;
    if (passed && !a.preview) {
      certificate = await award(db, ctx.env, user, exam, a.id);
      const link = `${new URL(ctx.request.url).origin}/#/certificate/${certificate.id}`;
      try {
        await sendEmail(ctx.env, user.email, `Your certificate: ${certificate.title}`,
          `Hi ${user.first_name},\n\nCongratulations on passing the ${exam.title}.\n\nYour certificate (${certificate.title}) is ready to view, print or save:\n${link}\n\nAnyone can check it's genuine with the code ${certificate.id}.`);
      } catch (e) { console.error('certificate email', e); } // a mail failure never undoes a pass
    }
    return json({ score, right: s.n_right, total: s.n, passed: !!passed, passMark: exam.pass_mark, preview: !!a.preview, certificate });
  }
  throw new HttpError(400, 'Unknown action.');
});

// Passing the level's exam completes that accreditation (Community needs nothing else).
async function award(db, env, user, exam, attemptId) {
  const accs = (await db.prepare('SELECT level FROM accreditations WHERE person_id = ?').bind(user.id).all()).results;
  const top = accs.reduce((m, r) => Math.max(m, rank(r.level)), -1);
  const newLevel = exam.level === 'Community' && top < rank('Community');
  if (newLevel) {
    await db.prepare('INSERT INTO accreditations (person_id, level, accredited_on, note) VALUES (?, ?, ?, ?)').bind(user.id, exam.level, today(env), `Passed ${exam.title}`).run();
    await syncLevel(db, user.id);
  }
  const pd = (await loadPd(db, env, user.id)).byPerson[user.id];
  const id = randomCertCode();
  const title = newLevel ? `${exam.level} Umpire` : `${exam.title}: passed`;
  await db.prepare('INSERT INTO certificates (id, person_id, kind, level, title, issued_at, expires_on, attempt_id, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, user.id, newLevel ? 'accreditation' : 'exam', exam.level, title, new Date().toISOString(),
      newLevel && pd && pd.status ? pd.status.expiresOn : null, attemptId, JSON.stringify({ exam: exam.id })).run();
  return { id, title };
}
