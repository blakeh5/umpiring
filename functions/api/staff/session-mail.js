// Emails about a training session. Staff only.
// GET  ?session=N → how many people each email would go to, and what has already been sent.
// POST { sessionId, kind: 'invite' | 'reminder' | 'cancel' } → sends it.

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { int, audit } from '../../../src/lib/util.js';
import { today } from '../../../src/lib/pd-data.js';
import { sendBatch } from '../../../src/lib/mail.js';
import { recipients, sessionEmail } from '../../../src/lib/session-mail.js';

const KINDS = ['invite', 'reminder', 'cancel'];
const MAX = 300; // Resend's free plan allows 100 emails a day, so a big send needs a paid plan: say so rather than half-send.

async function load(db, id) {
  const s = await db.prepare('SELECT * FROM training_sessions WHERE id = ?').bind(id).first();
  if (!s) throw new HttpError(404, 'That session was not found.');
  return s;
}

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin', 'instructor');
  const db = ctx.env.DB;
  const s = await load(db, int(new URL(ctx.request.url).searchParams.get('session'), 'a session'));
  const [invite, reminder, cancel, sent] = await Promise.all([
    recipients(db, s, 'invite'), recipients(db, s, 'reminder'), recipients(db, s, 'cancel'),
    db.prepare(`SELECT m.kind, m.recipients, m.sent_at, p.first_name || ' ' || p.last_name AS by
                  FROM session_mail m LEFT JOIN people p ON p.id = m.sent_by WHERE m.session_id = ? ORDER BY m.sent_at DESC LIMIT 10`).bind(s.id).all(),
  ]);
  return json({ counts: { invite: invite.length, reminder: reminder.length, cancel: cancel.length }, sent: sent.results, max: MAX });
});

export const onRequestPost = handle(async (ctx) => {
  const user = requireRole(ctx, 'admin', 'instructor');
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  const kind = b.kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, 'Choose which email to send.');
  const s = await load(db, int(b.sessionId, 'a session'));
  if (kind === 'cancel' ? s.status !== 'cancelled' : s.status !== 'published') throw new HttpError(400, kind === 'cancel' ? 'Cancel the session first, then tell people.' : 'That session has been cancelled.');
  if (s.session_date < today(ctx.env)) throw new HttpError(400, 'That session has already happened.');
  const recent = await db.prepare("SELECT 1 AS x FROM session_mail WHERE session_id = ? AND kind = ? AND sent_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-10 minutes')").bind(s.id, kind).first();
  if (recent) throw new HttpError(409, 'That email went out a few minutes ago. Give it a little while before sending it again.');
  const people = await recipients(db, s, kind);
  if (!people.length) throw new HttpError(400, kind === 'invite' ? 'Nobody with an email address matches this session.' : 'Nobody has said they are going yet.');
  if (people.length > MAX) throw new HttpError(400, `That would email ${people.length} people. Up to ${MAX} at a time.`);
  const origin = new URL(ctx.request.url).origin;
  let sent;
  try { sent = await sendBatch(ctx.env, people.map((p) => ({ to: p.email, ...sessionEmail(kind, s, p, origin) }))); }
  catch (e) { console.error('session mail', e); throw new HttpError(502, "The emails couldn't be sent. Nothing has been recorded, so you can try again. If it keeps failing, check the email service (Resend) daily limit."); }
  await db.prepare('INSERT INTO session_mail (session_id, kind, recipients, sent_by) VALUES (?, ?, ?, ?)').bind(s.id, kind, sent, user.id).run();
  await audit(db, user.id, `session-email-${kind}`, s.id, { recipients: sent });
  return json({ ok: true, sent });
});
