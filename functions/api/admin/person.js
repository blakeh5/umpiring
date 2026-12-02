// GET ?id=N → one person: details, roles, accreditation history, training hours and standing (admins only).
// POST { person } → adds (no id) or updates a person.
// POST { action: 'add-accreditation' | 'delete-accreditation' | 'add-hours' | 'delete-hours' | 'rules-check', ... }

import { handle, json, readJson, requireRole, HttpError } from '../../../src/lib/http.js';
import { loadPd, syncLevel, LEVELS } from '../../../src/lib/pd-data.js';
import { isDate, isEmail, text, int, audit, createPerson, clash, STATES } from '../../../src/lib/util.js';

export const onRequestGet = handle(async (ctx) => {
  requireRole(ctx, 'admin');
  const id = int(new URL(ctx.request.url).searchParams.get('id'), 'a person');
  const db = ctx.env.DB;
  const person = await db.prepare(
    `SELECT id, registration_id, first_name, last_name, email, club, state, level, accredited_on, window_start, active
       FROM people WHERE id = ?`
  ).bind(id).first();
  if (!person) throw new HttpError(404, 'That person is not on the roster.');
  const [roles, accs, pd, updates] = await Promise.all([
    db.prepare('SELECT role FROM person_roles WHERE person_id = ?').bind(id).all(),
    db.prepare('SELECT id, level, accredited_on, note FROM accreditations WHERE person_id = ? ORDER BY accredited_on DESC, id DESC').bind(id).all(),
    loadPd(db, ctx.env, id),
    db.prepare('SELECT training_year, title, published_at FROM rules_updates ORDER BY training_year DESC').all(),
  ]);
  const mine = pd.byPerson[id] || { status: null, entries: [], checks: [] };
  return json({
    person: { ...person, roles: roles.results.map((r) => r.role) },
    accreditations: accs.results,
    pd: mine.status, entries: mine.entries, checks: mine.checks,
    rulesUpdates: updates.results, today: pd.today,
  });
});

export const onRequestPost = handle(async (ctx) => {
  const admin = requireRole(ctx, 'admin');
  const db = ctx.env.DB;
  const body = await readJson(ctx.request);

  if (body.person) {
    const p = body.person;
    const v = {
      first_name: text(p.first_name, { required: true, max: 80, label: 'First name' }),
      last_name: text(p.last_name, { required: true, max: 80, label: 'Last name' }),
      email: text(p.email, { max: 254, label: 'Email' }),
      club: text(p.club, { max: 80, label: 'Club' }),
      state: String(p.state || 'SA').toUpperCase(),
      registration_id: text(p.registration_id, { max: 40, label: 'Registration number' }),
      window_start: p.window_start === '' || p.window_start == null ? null : Number(p.window_start),
      active: p.active === false || p.active === 0 ? 0 : 1,
    };
    if (v.email) v.email = v.email.toLowerCase();
    if (v.email && !isEmail(v.email)) throw new HttpError(400, "That email address doesn't look right.");
    if (!STATES.includes(v.state)) throw new HttpError(400, 'Choose a state.');
    if (v.window_start !== null && !(Number.isInteger(v.window_start) && v.window_start >= 2020 && v.window_start <= 2100)) {
      throw new HttpError(400, 'The first window should be a year such as 2027.');
    }
    if (!p.id) {
      if (!v.email) throw new HttpError(400, 'An email address is needed so they can sign in.');
      const id = await createPerson(db, v);
      if (v.window_start !== null) await db.prepare('UPDATE people SET window_start = ? WHERE id = ?').bind(v.window_start, id).run();
      await audit(db, admin.id, 'person-add', id, { name: `${v.first_name} ${v.last_name}` });
      return json({ ok: true, id });
    }
    const id = int(p.id, 'a person');
    if (id === admin.id && v.active === 0) throw new HttpError(400, "You can't deactivate yourself.");
    try {
      const r = await db.prepare(
        `UPDATE people SET first_name=?, last_name=?, email=?, club=?, state=?, window_start=?, active=?,
           registration_id = COALESCE(?, registration_id), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
      ).bind(v.first_name, v.last_name, v.email, v.club, v.state, v.window_start, v.active, v.registration_id, id).run();
      if (!r.meta.changes) throw new HttpError(404, 'That person is not on the roster.');
    } catch (e) {
      throw clash(e);
    }
    if (!v.active) await db.prepare('DELETE FROM sessions WHERE person_id = ?').bind(id).run();
    await audit(db, admin.id, 'person-edit', id, null);
    return json({ ok: true, id });
  }

  const personId = int(body.personId, 'a person');
  const exists = await db.prepare('SELECT id FROM people WHERE id = ?').bind(personId).first();
  if (!exists) throw new HttpError(404, 'That person is not on the roster.');

  switch (body.action) {
    case 'add-accreditation': {
      if (!LEVELS.includes(body.level)) throw new HttpError(400, 'Choose a level.');
      const on = body.accredited_on || null;
      if (on !== null && !isDate(on)) throw new HttpError(400, 'Enter the date as day, month and year.');
      await db.prepare('INSERT INTO accreditations (person_id, level, accredited_on, note, created_by) VALUES (?, ?, ?, ?, ?)')
        .bind(personId, body.level, on, text(body.note, { max: 200, label: 'Note' }), admin.id).run();
      await syncLevel(db, personId);
      await audit(db, admin.id, 'accreditation-add', personId, { level: body.level, on });
      break;
    }
    case 'delete-accreditation': {
      const r = await db.prepare('DELETE FROM accreditations WHERE id = ? AND person_id = ?').bind(int(body.id, 'an accreditation'), personId).run();
      if (!r.meta.changes) throw new HttpError(404, 'That accreditation was not found.');
      await syncLevel(db, personId);
      await audit(db, admin.id, 'accreditation-delete', personId, { id: body.id });
      break;
    }
    case 'add-hours': {
      if (!isDate(body.date)) throw new HttpError(400, 'Enter the date of the training.');
      const hours = Number(body.hours);
      if (!(hours > 0 && hours <= 40)) throw new HttpError(400, 'Hours should be between 0.25 and 40.');
      const what = text(body.description, { required: true, max: 200, label: 'What the training was' });
      await db.prepare("INSERT INTO pd_entries (person_id, entry_date, hours, kind, description, created_by) VALUES (?, ?, ?, 'other', ?, ?)")
        .bind(personId, body.date, Math.round(hours * 100) / 100, what, admin.id).run();
      await audit(db, admin.id, 'hours-add', personId, { date: body.date, hours, what });
      break;
    }
    case 'delete-hours': {
      const r = await db.prepare('DELETE FROM pd_entries WHERE id = ? AND person_id = ?').bind(int(body.id, 'an entry'), personId).run();
      if (!r.meta.changes) throw new HttpError(404, 'That entry was not found.');
      await audit(db, admin.id, 'hours-delete', personId, { id: body.id });
      break;
    }
    case 'rules-check': {
      const year = Number(body.year);
      if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new HttpError(400, 'Choose a training year.');
      if (body.on) {
        await db.prepare(
          "INSERT OR IGNORE INTO rules_checks (person_id, training_year, passed_on, source, recorded_by) VALUES (?, ?, date('now'), 'manual', ?)"
        ).bind(personId, year, admin.id).run();
      } else {
        await db.prepare("DELETE FROM rules_checks WHERE person_id = ? AND training_year = ? AND source = 'manual'").bind(personId, year).run();
      }
      await audit(db, admin.id, body.on ? 'rules-check-add' : 'rules-check-remove', personId, { year });
      break;
    }
    default:
      throw new HttpError(400, 'Unknown action.');
  }
  return json({ ok: true });
});
