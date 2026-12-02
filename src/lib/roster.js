// Roster import: validates a CSV export and adds or updates people by registration_id.
// Nobody is deleted by an import; people missing from it are reported so an admin can decide.

import { parseCsv } from './csv.js';

export const ROSTER_COLUMNS = [
  'registration_id', 'first_name', 'last_name', 'email', 'mobile', 'club', 'state',
  'level', 'accredited_on', 'expires_on', 'under_18', 'wwcc_expires', 'roles',
];
const REQUIRED = ['registration_id', 'first_name', 'last_name'];
const LEVELS = ['None', 'Community', 'Association', 'State', 'National'];
const ROLES = ['umpire', 'mentor', 'assessor', 'instructor', 'admin'];
const STATES = ['SA', 'VIC', 'NSW', 'QLD', 'WA', 'TAS', 'NT', 'ACT'];
const MAX_ROWS = 5000;

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;

// Accepts 2026-09-14 or 14/09/2026 (Australian order).
function normDate(v) {
  if (!v) return null;
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v;
  return isDate(iso) ? iso : undefined;
}

export function validateRoster(csvText) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return { people: [], errors: [{ line: 1, message: 'The file has no rows under its headings.' }] };
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const missing = REQUIRED.filter((c) => !header.includes(c));
  if (missing.length) return { people: [], errors: [{ line: 1, message: `Missing columns: ${missing.join(', ')}` }] };
  if (rows.length - 1 > MAX_ROWS) return { people: [], errors: [{ line: 1, message: `More than ${MAX_ROWS} rows.` }] };
  const unknown = header.filter((h) => h && !ROSTER_COLUMNS.includes(h));

  const people = [];
  const errors = [];
  const seenIds = new Set();
  const seenEmails = new Set();
  rows.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (c) => {
      const idx = header.indexOf(c);
      return idx < 0 ? '' : (cells[idx] || '').trim();
    };
    const bad = (m) => errors.push({ line, message: m });
    const p = {
      registration_id: get('registration_id'),
      first_name: get('first_name'),
      last_name: get('last_name'),
      email: get('email').toLowerCase() || null,
      mobile: get('mobile') || null,
      club: get('club') || null,
      state: (get('state') || 'SA').toUpperCase(),
      level: get('level') || 'None',
      accredited_on: normDate(get('accredited_on')),
      expires_on: normDate(get('expires_on')),
      under_18: /^(yes|y|true|1)$/i.test(get('under_18')) ? 1 : 0,
      wwcc_expires: normDate(get('wwcc_expires')),
      roles: get('roles') ? get('roles').toLowerCase().split(/[;|,\s]+/).filter(Boolean) : [],
    };
    const before = errors.length;
    for (const c of REQUIRED) if (!p[c]) bad(`${c} is empty`);
    if (p.registration_id && seenIds.has(p.registration_id)) bad(`registration_id ${p.registration_id} appears twice`);
    if (p.email && !isEmail(p.email)) bad(`email "${p.email}" doesn't look right`);
    if (p.email && seenEmails.has(p.email)) bad(`email ${p.email} appears twice`);
    const lvl = LEVELS.find((l) => l.toLowerCase() === p.level.toLowerCase());
    if (!lvl) bad(`level "${p.level}" isn't one of ${LEVELS.join(', ')}`);
    else p.level = lvl;
    if (!STATES.includes(p.state)) bad(`state "${p.state}" isn't an Australian state or territory code`);
    for (const k of ['accredited_on', 'expires_on', 'wwcc_expires']) if (p[k] === undefined) bad(`${k} should be a date like 2026-09-14`);
    const badRoles = p.roles.filter((r) => !ROLES.includes(r));
    if (badRoles.length) bad(`unknown role ${badRoles.join(', ')}`);
    if (!p.roles.includes('umpire')) p.roles.unshift('umpire');
    if (errors.length === before) {
      seenIds.add(p.registration_id);
      if (p.email) seenEmails.add(p.email);
      people.push(p);
    }
  });
  return { people, errors, ignoredColumns: unknown };
}

// Writes validated people. Only runs when there are no errors, so an import is all or nothing.
export async function importRoster(db, people) {
  let added = 0;
  let updated = 0;
  const existing = new Map();
  const res = await db.prepare('SELECT id, registration_id, email FROM people').all();
  for (const r of res.results) existing.set(r.registration_id, r);

  // An email must not move to a different person by accident.
  const emailOwner = new Map(res.results.filter((r) => r.email).map((r) => [r.email.toLowerCase(), r.registration_id]));
  const clashes = people.filter((p) => p.email && emailOwner.has(p.email) && emailOwner.get(p.email) !== p.registration_id
    && !people.some((q) => q.registration_id === emailOwner.get(p.email)));
  if (clashes.length) {
    return { added: 0, updated: 0, errors: clashes.map((p) => ({ line: null, message: `email ${p.email} already belongs to another registration` })) };
  }

  const stmts = [];
  for (const p of people) {
    const vals = [p.first_name, p.last_name, p.email, p.mobile, p.club, p.state, p.level,
      p.accredited_on, p.expires_on, p.under_18, p.wwcc_expires];
    if (existing.has(p.registration_id)) {
      updated++;
      stmts.push(db.prepare(
        `UPDATE people SET first_name=?, last_name=?, email=?, mobile=?, club=?, state=?, level=?,
           accredited_on=?, expires_on=?, under_18=?, wwcc_expires=?, active=1,
           updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE registration_id=?`
      ).bind(...vals, p.registration_id));
    } else {
      added++;
      stmts.push(db.prepare(
        `INSERT INTO people (registration_id, first_name, last_name, email, mobile, club, state, level,
           accredited_on, expires_on, under_18, wwcc_expires) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(p.registration_id, ...vals));
    }
  }
  // Emails are cleared first so two people can swap addresses in one import without a unique clash.
  const ids = people.map((p) => p.registration_id);
  const clear = ids.map((id) => db.prepare('UPDATE people SET email = NULL WHERE registration_id = ?').bind(id));
  await db.batch([...clear, ...stmts]);

  // Roles from the file replace roles for those people. 'admin' is never set or removed by an import.
  const roleStmts = [];
  for (const p of people) {
    const sub = '(SELECT id FROM people WHERE registration_id = ?)';
    roleStmts.push(db.prepare(`DELETE FROM person_roles WHERE person_id = ${sub} AND role <> 'admin'`).bind(p.registration_id));
    for (const r of p.roles.filter((x) => x !== 'admin')) {
      roleStmts.push(db.prepare(`INSERT OR IGNORE INTO person_roles (person_id, role) VALUES (${sub}, ?)`).bind(p.registration_id, r));
    }
  }
  if (roleStmts.length) await db.batch(roleStmts);

  // A level in the file becomes part of the accreditation history if it isn't there already.
  const accStmts = people.filter((p) => p.level !== 'None').map((p) => db.prepare(
    `INSERT INTO accreditations (person_id, level, accredited_on)
     SELECT id, ?, ? FROM people WHERE registration_id = ?
        AND NOT EXISTS (SELECT 1 FROM accreditations a WHERE a.person_id = people.id AND a.level = ?)`
  ).bind(p.level, p.accredited_on, p.registration_id, p.level));
  if (accStmts.length) await db.batch(accStmts);

  const notInFile = [...existing.keys()].filter((id) => !ids.includes(id));
  return { added, updated, notInFile: notInFile.length, errors: [] };
}
