// GET → the module map with the signed-in person's progress.
// POST { moduleId, action: 'start' | 'complete', rating (1-4), reflection } → records progress.
// Completing a module earns its training hours once per two-year window.

import { handle, json, readJson, requireUser, HttpError } from '../../src/lib/http.js';
import { loadPd, today } from '../../src/lib/pd-data.js';
import { text } from '../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  const user = requireUser(ctx);
  const res = await ctx.env.DB.prepare(
    `SELECT m.id, m.title, m.level, m.stream, m.strands, m.main_format, m.game_focus, m.endorsement,
            m.phase, m.status, m.pd_hours, COALESCE(mp.status, 'not started') AS my_status, mp.completed_at, mp.self_rating, mp.clarity
       FROM modules m LEFT JOIN module_progress mp ON mp.module_id = m.id AND mp.person_id = ?
      ORDER BY m.sort_order`
  ).bind(user.id).all();
  return json({ modules: res.results });
});

export const onRequestPost = handle(async (ctx) => {
  const user = requireUser(ctx);
  const db = ctx.env.DB;
  const b = await readJson(ctx.request);
  const m = await db.prepare('SELECT id, title, status, pd_hours FROM modules WHERE id = ?').bind(String(b.moduleId || '')).first();
  if (!m) throw new HttpError(404, 'That module was not found.');
  const admin = user.roles.includes('admin');
  if (m.status !== 'Live' && !admin) throw new HttpError(403, "That module isn't open yet.");
  const now = new Date().toISOString();

  if (b.action === 'start') {
    await db.prepare(
      `INSERT INTO module_progress (person_id, module_id, status, started_at) VALUES (?, ?, 'started', ?)
       ON CONFLICT(person_id, module_id) DO NOTHING`
    ).bind(user.id, m.id, now).run();
    return json({ ok: true });
  }
  if (b.action !== 'complete') throw new HttpError(400, 'Unknown action.');
  const rating = Number(b.rating);
  if (!(Number.isInteger(rating) && rating >= 1 && rating <= 4)) throw new HttpError(400, 'Rate how confident you feel, from 1 to 4.');
  const reflection = text(b.reflection, { max: 1000, label: 'Your note' });
  const clarity = b.clarity == null || b.clarity === '' ? null : Number(b.clarity);
  if (clarity !== null && !(Number.isInteger(clarity) && clarity >= 1 && clarity <= 4)) throw new HttpError(400, 'Rate how clear the module was, from 1 to 4.');
  const feedback = text(b.feedback, { max: 2000, label: 'Your feedback' });
  await db.prepare(
    `INSERT INTO module_progress (person_id, module_id, status, self_rating, completed_at, started_at, reflection, clarity, feedback)
     VALUES (?, ?, 'completed', ?, ?, ?, ?, ?, ?)
     ON CONFLICT(person_id, module_id) DO UPDATE SET status = 'completed', self_rating = excluded.self_rating,
       completed_at = excluded.completed_at, reflection = excluded.reflection, clarity = excluded.clarity, feedback = excluded.feedback`
  ).bind(user.id, m.id, rating, now, now, reflection, clarity, feedback).run();

  // Training hours: once per window, and only once someone is accredited (the accreditation course itself is free).
  let hours = 0;
  if (m.pd_hours > 0) {
    const pd = (await loadPd(db, ctx.env, user.id)).byPerson[user.id];
    const w = pd && pd.status && pd.status.phase !== 'none' && pd.status.phase !== 'accreditation-year' ? pd.status.window : null;
    if (w) {
      const dup = await db.prepare("SELECT 1 FROM pd_entries WHERE person_id = ? AND kind = 'module' AND ref = ? AND entry_date >= ?")
        .bind(user.id, m.id, `${w.start}-07-01`).first();
      if (!dup) {
        await db.prepare("INSERT INTO pd_entries (person_id, entry_date, hours, kind, ref, description) VALUES (?, ?, ?, 'module', ?, ?)")
          .bind(user.id, today(ctx.env), m.pd_hours, m.id, `Online module ${m.id}: ${m.title}`).run();
        hours = m.pd_hours;
      }
    }
  }
  return json({ ok: true, hours });
});
