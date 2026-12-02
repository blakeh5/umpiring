// POST { kind: 'lesson', ref: 'C-03', page } | { kind: 'question', ref: 'Q-C001', version } | { kind: 'question', attemptId, position }
//      plus { message } → records a problem report and emails the admins.
import { handle, json, readJson, requireUser, HttpError } from '../../src/lib/http.js';
import { text } from '../../src/lib/util.js';
import { sendEmail } from '../../src/lib/mail.js';

export const onRequestPost = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  const message = text(b.message, { required: true, max: 2000, label: 'A description of the problem' });
  let kind, ref, version = null;
  const page = text(b.page, { max: 120, label: 'The page' });
  if (b.kind === 'lesson') {
    kind = 'lesson'; ref = String(b.ref || '');
    if (!(await db.prepare('SELECT 1 FROM modules WHERE id = ?').bind(ref).first())) throw new HttpError(404, 'That module was not found.');
  } else if (b.kind === 'question' && b.attemptId) {
    // From an exam: the browser never sees the question number, so look it up from the person's own attempt.
    const it = await db.prepare('SELECT i.question_id, i.version FROM attempt_items i JOIN attempts a ON a.id = i.attempt_id WHERE a.id = ? AND a.person_id = ? AND i.position = ?')
      .bind(String(b.attemptId), user.id, Number(b.position)).first();
    if (!it) throw new HttpError(404, 'That question was not found.');
    kind = 'question'; ref = it.question_id; version = it.version;
  } else if (b.kind === 'question') {
    kind = 'question'; ref = String(b.ref || ''); version = Number(b.version) || null;
    if (!(await db.prepare('SELECT 1 FROM questions WHERE id = ?').bind(ref).first())) throw new HttpError(404, 'That question was not found.');
  } else {
    throw new HttpError(400, 'Choose what the problem is with.');
  }
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM problem_reports WHERE person_id = ? AND created_at > ?").bind(user.id, new Date(Date.now() - 3600000).toISOString()).first();
  if (recent.n >= 20) throw new HttpError(429, "You've sent a lot of reports this hour. Please try again later.");
  await db.prepare('INSERT INTO problem_reports (person_id, kind, ref, version, page, message) VALUES (?, ?, ?, ?, ?, ?)').bind(user.id, kind, ref, version, page, message).run();
  const admins = (await db.prepare("SELECT p.email FROM people p JOIN person_roles r ON r.person_id = p.id WHERE r.role = 'admin' AND p.active = 1 AND p.email IS NOT NULL").all()).results;
  const origin = new URL(ctx.request.url).origin;
  for (const a of admins) {
    try {
      await sendEmail(ctx.env, a.email, `Problem reported: ${ref}${version ? ' v' + version : ''}`,
        `${user.first_name} ${user.last_name} reported a problem with ${kind} ${ref}${version ? ' (version ' + version + ')' : ''}${page ? ', page "' + page + '"' : ''}:\n\n${message}\n\nSee all reports: ${origin}/#/admin/content`);
    } catch (e) { console.error('report email', e); }
  }
  return json({ ok: true });
});
