// GET → the survey, whether it's open, and whether you've answered. POST { answers } → saves your answers (once).
import { handle, json, readJson, requireUser, HttpError } from '../../src/lib/http.js';
import { SURVEY, SURVEY_ID, validateAnswers } from '../../src/lib/survey.js';

const isOpen = async (db) => ((await db.prepare("SELECT value FROM app_settings WHERE key = 'survey_open'").first()) || {}).value === '1';

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const done = await db.prepare('SELECT submitted_at FROM survey_responses WHERE person_id = ? AND survey = ?').bind(user.id, SURVEY_ID).first();
  return json({ id: SURVEY_ID, open: await isOpen(db), answered: !!done, questions: SURVEY });
});

export const onRequestPost = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  if (!(await isOpen(db))) throw new HttpError(400, 'The survey is closed.');
  const b = await readJson(ctx.request, 16 * 1024);
  const v = validateAnswers(b.answers);
  if (v.error) throw new HttpError(400, v.error);
  const r = await db.prepare('INSERT OR IGNORE INTO survey_responses (person_id, survey, answers_json) VALUES (?, ?, ?)').bind(user.id, SURVEY_ID, JSON.stringify(v.answers)).run();
  if (!r.meta.changes) throw new HttpError(409, "You've already answered the survey. Thank you.");
  return json({ ok: true });
});
