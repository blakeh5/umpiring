// GET → everything needed to judge the pilot: who's signed in, module progress and feedback, check results,
// the most-missed questions and the survey. POST { surveyOpen } → opens or closes the end-of-pilot survey.
import { handle, json, readJson, requireRole } from '../../../src/lib/http.js';
import { SURVEY, SURVEY_ID } from '../../../src/lib/survey.js';
import { audit } from '../../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const level = new URL(ctx.request.url).searchParams.get('level') || 'Community';
  const q = (sql, ...b) => db.prepare(sql).bind(...b).all().then((r) => r.results);
  const [people, modules, progress, attempts, missed, survey, open] = await Promise.all([
    q(`SELECT id, first_name, last_name, club, state, level, last_sign_in_at, welcomed_at, created_at FROM people WHERE active = 1 ORDER BY last_name, first_name`),
    q('SELECT id, title, endorsement FROM modules WHERE level = ? ORDER BY sort_order', level),
    q(`SELECT mp.person_id, mp.module_id, mp.status, mp.self_rating, mp.clarity, mp.feedback, mp.completed_at FROM module_progress mp
         JOIN modules m ON m.id = mp.module_id WHERE m.level = ?`, level),
    q(`SELECT a.id, a.person_id, a.exam_id, a.started_at, a.submitted_at, a.score, a.passed FROM attempts a JOIN exams e ON e.id = a.exam_id
        WHERE e.level = ? AND a.preview = 0 ORDER BY a.started_at`, level),
    q(`SELECT i.question_id AS id, COUNT(*) AS answered, SUM(i.correct) AS correct, v.stem, q.topic
         FROM attempt_items i JOIN attempts a ON a.id = i.attempt_id JOIN questions q ON q.id = i.question_id
         JOIN question_versions v ON v.question_id = i.question_id AND v.version = i.version
        WHERE a.preview = 0 AND i.answer_given_json IS NOT NULL GROUP BY i.question_id HAVING SUM(i.correct) < COUNT(*)
        ORDER BY (1.0 * SUM(i.correct) / COUNT(*)), COUNT(*) DESC LIMIT 15`),
    q('SELECT s.person_id, s.answers_json, s.submitted_at, p.first_name, p.last_name FROM survey_responses s JOIN people p ON p.id = s.person_id WHERE s.survey = ?', SURVEY_ID),
    db.prepare("SELECT value FROM app_settings WHERE key = 'survey_open'").first(),
  ]);
  return json({
    level, people, modules, progress, attempts, missed,
    survey: { id: SURVEY_ID, open: (open || {}).value === '1', questions: SURVEY, responses: survey.map((r) => ({ ...r, answers: JSON.parse(r.answers_json) })) },
  });
});

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const b = await readJson(ctx.request);
  await ctx.env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('survey_open', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(b.surveyOpen ? '1' : '0').run();
  await audit(ctx.env.DB, admin.id, b.surveyOpen ? 'survey-open' : 'survey-close', SURVEY_ID, null);
  return json({ ok: true });
});
