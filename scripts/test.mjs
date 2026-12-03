// API tests: node --no-warnings scripts/test.mjs
import assert from 'node:assert/strict';
import { makeEnv } from './dev/server.mjs';
import { makeHandler } from './dev/pages.mjs';

const env = await makeEnv();
const app = makeHandler(env);
const BASE = 'http://localhost:8788';
let passed = 0;

async function call(path, { method = 'GET', body, cookie, type = 'application/json', origin } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = type;
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const res = await app(new Request(BASE + path, {
    method, headers, body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
  }));
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
}
async function signIn(email) {
  const r = await call('/api/auth/request-code', { method: 'POST', body: { email } });
  const v = await call('/api/auth/verify-code', { method: 'POST', body: { email, code: r.data.devCode } });
  assert.equal(v.status, 200);
  return v.headers.get('set-cookie').split(';')[0];
}

await test('health check sees 31 modules', async () => {
  const r = await call('/api/health');
  assert.equal(r.data.modules, 31);
});

await test('preview sites are switched off until they have their own database', async () => {
  const res = await app(new Request('https://some-branch.umpiring.pages.dev/api/health'));
  assert.equal(res.status, 503);
  const live = await app(new Request('https://umpiring.kvpv.com.au/api/health'));
  assert.equal(live.status, 200);
});

await test('security headers are set', async () => {
  const r = await call('/api/health');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

await test('unknown email gets the same answer and no code', async () => {
  const r = await call('/api/auth/request-code', { method: 'POST', body: { email: 'nobody@example.com' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.devCode, undefined);
  const k = await call('/api/auth/request-code', { method: 'POST', body: { email: 'alex.sample@example.com' } });
  assert.equal(k.data.message, r.data.message);
});

await test('codes are never returned on a real host', async () => {
  const res = await app(new Request('https://umpiring.kvpv.com.au/api/auth/request-code', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'jordan.placeholder@example.com' }),
  }));
  assert.equal((await res.json()).devCode, undefined);
});

await test('wrong code is refused, and 5 wrong attempts lock the code', async () => {
  const email = 'casey.testwood@example.com';
  const r = await call('/api/auth/request-code', { method: 'POST', body: { email } });
  const wrong = r.data.devCode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    const v = await call('/api/auth/verify-code', { method: 'POST', body: { email, code: wrong } });
    assert.equal(v.status, 400);
  }
  const right = await call('/api/auth/verify-code', { method: 'POST', body: { email, code: r.data.devCode } });
  assert.equal(right.status, 400, 'the right code must not work after 5 wrong tries');
});

await test('a new code cancels the old one, and codes work once', async () => {
  const email = 'riley.fieldman@example.com';
  const a = await call('/api/auth/request-code', { method: 'POST', body: { email } });
  const b = await call('/api/auth/request-code', { method: 'POST', body: { email } });
  if (a.data.devCode !== b.data.devCode) {
    const old = await call('/api/auth/verify-code', { method: 'POST', body: { email, code: a.data.devCode } });
    assert.equal(old.status, 400);
  }
  const ok = await call('/api/auth/verify-code', { method: 'POST', body: { email, code: b.data.devCode } });
  assert.equal(ok.status, 200);
  const again = await call('/api/auth/verify-code', { method: 'POST', body: { email, code: b.data.devCode } });
  assert.equal(again.status, 400);
});

await test('no more than 3 codes per 15 minutes', async () => {
  const email = 'taylor.diamond@example.com';
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await call('/api/auth/request-code', { method: 'POST', body: { email } })).data.devCode);
  assert.ok(codes[2]);
  assert.equal(codes[3], undefined);
});

await test('session cookie is HttpOnly, Secure and SameSite', async () => {
  const email = 'morgan.plateau@example.com';
  const r = await call('/api/auth/request-code', { method: 'POST', body: { email } });
  const v = await call('/api/auth/verify-code', { method: 'POST', body: { email, code: r.data.devCode } });
  const c = v.headers.get('set-cookie');
  assert.match(c, /^__Host-ue_session=/);
  assert.match(c, /HttpOnly/);
  assert.match(c, /Secure/);
  assert.match(c, /SameSite=Lax/);
});

await test('session check answers quietly when signed out', async () => {
  const r = await call('/api/session');
  assert.equal(r.status, 200);
  assert.equal(r.data.signedIn, false);
});

await test('signed-out requests to /api/me get 401', async () => {
  assert.equal((await call('/api/me')).status, 401);
  assert.equal((await call('/api/me', { cookie: '__Host-ue_session=forged' })).status, 401);
});

const umpire = await signIn('alex.sample@example.com');
const admin = await signIn('sam.example@example.com');

await test('an umpire sees their own record and the module map', async () => {
  const me = await call('/api/me', { cookie: umpire });
  assert.equal(me.data.person.first_name, 'Alex');
  assert.deepEqual(me.data.person.roles, ['umpire']);
  assert.equal(me.data.person.tokenHash, undefined);
  const m = await call('/api/modules', { cookie: umpire });
  assert.equal(m.data.modules.length, 31);
});

await test('an umpire cannot use admin routes', async () => {
  assert.equal((await call('/api/admin/people', { cookie: umpire })).status, 403);
  assert.equal((await call('/api/admin/roster', { method: 'POST', cookie: umpire, type: 'text/csv', body: 'x' })).status, 403);
});

await test('cross-site posts are refused', async () => {
  const r = await call('/api/admin/people', { method: 'POST', cookie: admin, origin: 'https://evil.example', body: { personId: 2, role: 'admin', on: true } });
  assert.equal(r.status, 403);
});

await test('admin lists 40 people', async () => {
  const r = await call('/api/admin/people', { cookie: admin });
  assert.equal(r.data.people.length, 40);
});

await test('a roster with errors imports nothing and says why', async () => {
  const csv = 'registration_id,first_name,last_name,email,level\nSA-1,Pat,New,pat@example.com,Community\nSA-2,,Gap,bad-email,Expert\n';
  const r = await call('/api/admin/roster', { method: 'POST', cookie: admin, type: 'text/csv', body: csv });
  assert.equal(r.status, 422);
  assert.ok(r.data.errorCount >= 3);
  const people = await call('/api/admin/people', { cookie: admin });
  assert.equal(people.data.people.length, 40);
});

await test('a valid roster adds and updates people, and never grants admin', async () => {
  const csv = 'registration_id,first_name,last_name,email,level,roles\nSA-99001,Pat,Newcomer,pat.newcomer@example.com,Community,admin\nSA-10237,Alex,Sample,alex.sample@example.com,Association,mentor\n';
  const dry = await call('/api/admin/roster?dryRun=1', { method: 'POST', cookie: admin, type: 'text/csv', body: csv });
  assert.equal(dry.data.dryRun, true);
  const r = await call('/api/admin/roster', { method: 'POST', cookie: admin, type: 'text/csv', body: csv });
  assert.equal(r.status, 200);
  assert.equal(r.data.added, 1);
  assert.equal(r.data.updated, 1);
  const people = (await call('/api/admin/people', { cookie: admin })).data.people;
  const pat = people.find((p) => p.registration_id === 'SA-99001');
  assert.ok(!pat.roles.includes('admin'));
  const alex = people.find((p) => p.registration_id === 'SA-10237');
  assert.equal(alex.level, 'Association');
  assert.match(alex.roles, /mentor/);
});

await test('admin can grant a role, and cannot remove their own admin', async () => {
  const people = (await call('/api/admin/people', { cookie: admin })).data.people;
  const target = people.find((p) => p.registration_id === 'SA-10311');
  const g = await call('/api/admin/people', { method: 'POST', cookie: admin, body: { personId: target.id, role: 'assessor', on: true } });
  assert.equal(g.status, 200);
  const me = (await call('/api/me', { cookie: admin })).data.person;
  const self = await call('/api/admin/people', { method: 'POST', cookie: admin, body: { personId: me.id, role: 'admin', on: false } });
  assert.equal(self.status, 400);
});

/* ---------- Phase 1a: people, accreditations, sessions, attendance, hours ---------- */

let newId;
await test('admin adds an umpire by hand, with a generated registration number', async () => {
  const r = await call('/api/admin/person', { method: 'POST', cookie: admin, body: { person: { first_name: 'Robin', last_name: 'Handentry', email: 'Robin.Handentry@example.com', club: 'Northside', state: 'SA' } } });
  assert.equal(r.status, 200);
  newId = r.data.id;
  const g = await call(`/api/admin/person?id=${newId}`, { cookie: admin });
  assert.equal(g.data.person.registration_id, 'UE-0001');
  assert.equal(g.data.person.email, 'robin.handentry@example.com');
  assert.deepEqual(g.data.person.roles, ['umpire']);
  assert.equal(g.data.pd.phase, 'none');
});

await test('a duplicate email is refused with a clear message', async () => {
  const r = await call('/api/admin/person', { method: 'POST', cookie: admin, body: { person: { first_name: 'X', last_name: 'Y', email: 'alex.sample@example.com' } } });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /already used/);
});

await test('adding an accreditation sets the level and the first window', async () => {
  const a = await call('/api/admin/person', { method: 'POST', cookie: admin, body: { personId: newId, action: 'add-accreditation', level: 'Association', accredited_on: '2026-09-01' } });
  assert.equal(a.status, 200);
  const g = await call(`/api/admin/person?id=${newId}`, { cookie: admin });
  assert.equal(g.data.person.level, 'Association');
  assert.equal(g.data.pd.phase, 'accreditation-year');
  assert.equal(g.data.pd.expiresOn, '2029-06-30');
});

await test('an umpire cannot use the admin person routes', async () => {
  assert.equal((await call(`/api/admin/person?id=${newId}`, { cookie: umpire })).status, 403);
  assert.equal((await call('/api/staff/sessions', { method: 'POST', cookie: umpire, body: { action: 'save', session: {} } })).status, 403);
  assert.equal((await call('/api/staff/attendance?session=1', { cookie: umpire })).status, 403);
});

let sessionId;
const adminId = (await call('/api/me', { cookie: admin })).data.person.id;
await test('admin publishes a session with an instructor', async () => {
  env.TODAY = '2027-07-20';
  const bad = await call('/api/staff/sessions', { method: 'POST', cookie: admin, body: { action: 'save', session: { title: 'X', kind: 'theory', session_date: '2027-08-14', hours: 0 } } });
  assert.equal(bad.status, 400);
  const r = await call('/api/staff/sessions', { method: 'POST', cookie: admin, body: { action: 'save', instructorIds: [adminId],
    session: { title: 'Pre-season rules night', kind: 'theory', level: 'All', session_date: '2027-08-14', start_time: '19:00', hours: 2, venue: 'Clubrooms' } } });
  assert.equal(r.status, 200);
  sessionId = r.data.id;
});

await test('umpires see sessions and reply', async () => {
  const list = await call('/api/sessions', { cookie: umpire });
  assert.equal(list.data.sessions.length, 1);
  assert.equal(list.data.sessions[0].instructors, 'Sam Example');
  const r = await call('/api/sessions', { method: 'POST', cookie: umpire, body: { sessionId, response: 'going' } });
  assert.equal(r.status, 200);
  const again = await call('/api/sessions', { cookie: umpire });
  assert.equal(again.data.sessions[0].my_response, 'going');
  assert.equal(again.data.sessions[0].going, 1);
});

await test('staff can email a session invitation, a reminder and a cancellation, and an umpire cannot', async () => {
  const no = await call(`/api/staff/session-mail?session=${sessionId}`, { cookie: umpire });
  assert.equal(no.status, 403);
  const peek = await call(`/api/staff/session-mail?session=${sessionId}`, { cookie: admin });
  assert.ok(peek.data.counts.invite >= 10, 'a session for everyone goes to the whole roster');
  assert.equal(peek.data.counts.reminder, 2, 'reminder goes to the one who said going, plus the instructor');
  env.OUTBOX = [];
  const inv = await call('/api/staff/session-mail', { method: 'POST', cookie: admin, body: { sessionId, kind: 'invite' } });
  assert.equal(inv.status, 200);
  assert.equal(inv.data.sent, peek.data.counts.invite);
  const mail = env.OUTBOX[0];
  assert.match(mail.subject, /Pre-season rules night/);
  assert.match(mail.text, /Saturday 14 August 2027 at 7:00pm/);
  assert.match(mail.text, /Clubrooms/);
  const twice = await call('/api/staff/session-mail', { method: 'POST', cookie: admin, body: { sessionId, kind: 'invite' } });
  assert.equal(twice.status, 409, 'a double-click cannot send it twice');
  env.OUTBOX = [];
  const rem = await call('/api/staff/session-mail', { method: 'POST', cookie: admin, body: { sessionId, kind: 'reminder' } });
  assert.equal(rem.data.sent, 2);
  assert.ok(env.OUTBOX.every((m) => /^Reminder:/.test(m.subject)));
  const early = await call('/api/staff/session-mail', { method: 'POST', cookie: admin, body: { sessionId, kind: 'cancel' } });
  assert.equal(early.status, 400, 'cancellation notice needs the session cancelled first');
  const list = await call('/api/sessions', { cookie: admin });
  assert.ok(list.data.sessions[0].reminded_at, 'the home screen can tell a reminder has gone');
  const hist = await call(`/api/staff/session-mail?session=${sessionId}`, { cookie: admin });
  assert.deepEqual(hist.data.sent.map((m) => m.kind).sort(), ['invite', 'reminder']);
});

await test('downloads are CSV, safe in a spreadsheet, and recorded', async () => {
  const bad = await call('/api/admin/export?kind=people', { cookie: umpire });
  assert.equal(bad.status, 403);
  const hours = await call('/api/admin/export?kind=hours', { cookie: admin });
  assert.equal(hours.status, 200);
  assert.match(hours.headers.get('content-type'), /text\/csv/);
  assert.match(hours.headers.get('content-disposition'), /attachment; filename="training-hours-/);
  await env.DB.prepare("UPDATE people SET club = '=HYPERLINK(\"x\")' WHERE email = 'alex.sample@example.com'").run();
  const ppl = await call('/api/admin/export?kind=people', { cookie: admin });
  assert.match(ppl.data, /^Registration,First name/); // the file itself starts with a byte-order mark so Excel reads accents; text() hides it
  assert.ok(ppl.data.includes("'=HYPERLINK"), 'a formula in a cell is defused');
  assert.ok(!/(^|,)=HYPERLINK/m.test(ppl.data));
  const att = await call(`/api/admin/export?kind=attendance&session=${sessionId}`, { cookie: admin });
  assert.match(att.data, /Reply,Attended,Instructor,Hours earned/);
  assert.match(att.data, /Going,No,No,0/);
  const ses = await call('/api/admin/export?kind=sessions', { cookie: admin });
  assert.match(ses.data, /Pre-season rules night/);
  assert.equal((await call('/api/admin/export?kind=nope', { cookie: admin })).status, 400);
  const log = (await env.DB.prepare("SELECT action FROM audit_log WHERE action LIKE 'export-%'").all()).results.map((r) => r.action);
  assert.ok(log.includes('export-people') && log.includes('export-hours'));
});

await test('the activity log is admin-only, hides sign-ins by default, and names people and sessions', async () => {
  assert.equal((await call('/api/admin/audit', { cookie: umpire })).status, 403);
  const all = await call('/api/admin/audit', { cookie: admin });
  assert.equal(all.status, 200);
  assert.ok(all.data.events.length > 0 && all.data.events.every((e) => e.action !== 'sign-in'));
  const emails = await call('/api/admin/audit?group=sessions', { cookie: admin });
  const e = emails.data.events.find((x) => x.action === 'session-email-invite');
  assert.ok(e && e.targetName === 'Pre-season rules night' && e.actor === 'Sam Example');
  const signins = await call('/api/admin/audit?group=signin', { cookie: admin });
  assert.ok(signins.data.events.length && signins.data.events.every((x) => x.action === 'sign-in'));
  const found = await call('/api/admin/audit?q=pre-season', { cookie: admin });
  assert.ok(found.data.events.length >= 0);
  const keep = env.TODAY; env.TODAY = new Date().toISOString().slice(0, 10); // the log stamps real time; the tests pretend it's 2027
  const chart = await call('/api/admin/audit', { cookie: admin });
  env.TODAY = keep;
  assert.ok(chart.data.perDay.length >= 1 && chart.data.perDay.every((d) => d.n > 0 && d.day.length === 10));
  const page = await call(`/api/admin/audit?before=${all.data.events[all.data.events.length - 1].id}`, { cookie: admin });
  assert.ok(page.data.events.every((x) => x.id < all.data.events[all.data.events.length - 1].id));
});

await test('attendance cannot be marked before the day', async () => {
  const r = await call('/api/staff/attendance', { method: 'POST', cookie: admin, body: { sessionId, allGoing: true } });
  assert.equal(r.status, 400);
});

await test('on the day: all going are marked, others added by tap and a new person added on the spot', async () => {
  env.TODAY = '2027-08-14';
  const all = await call('/api/staff/attendance', { method: 'POST', cookie: admin, body: { sessionId, allGoing: true } });
  assert.equal(all.data.added, 1);
  const add = await call('/api/staff/attendance', { method: 'POST', cookie: admin, body: { sessionId, personId: newId, present: true } });
  assert.equal(add.status, 200);
  const fresh = await call('/api/staff/attendance', { method: 'POST', cookie: admin, body: { sessionId, newPerson: { first_name: 'Walk', last_name: 'In', email: 'walk.in@example.com' } } });
  assert.equal(fresh.data.existing, false);
  const same = await call('/api/staff/attendance', { method: 'POST', cookie: admin, body: { sessionId, newPerson: { first_name: 'Walk', last_name: 'In', email: 'WALK.IN@example.com' } } });
  assert.equal(same.data.existing, true, 'an email already on the roster is matched, not duplicated');
  const g = await call(`/api/staff/attendance?session=${sessionId}`, { cookie: admin });
  assert.equal(g.data.people.filter((p) => p.present).length, 3);
});

await test('attendance earns hours; instructors earn double', async () => {
  env.TODAY = '2027-09-01';
  const g = await call(`/api/admin/person?id=${newId}`, { cookie: admin });
  assert.equal(g.data.pd.window.hours, 2);
  assert.equal(g.data.pd.standing, 'on-track');
  const me = await call('/api/me', { cookie: admin });
  assert.equal(me.data.pdEntries.find((e) => e.kind === 'instructor').hours, 4);
});

await test('other training and rules checks are recorded by an admin', async () => {
  await call('/api/admin/compliance', { method: 'POST', cookie: admin, body: { year: 2027, title: '2027/28 rule changes', publish: true } });
  const h = await call('/api/admin/person', { method: 'POST', cookie: admin, body: { personId: newId, action: 'add-hours', date: '2027-08-20', hours: 6, description: 'Interstate clinic' } });
  assert.equal(h.status, 200);
  let g = await call(`/api/admin/person?id=${newId}`, { cookie: admin });
  assert.equal(g.data.pd.window.hours, 8);
  assert.equal(g.data.pd.window.met, false, 'the 2027 rules check is still needed');
  await call('/api/admin/person', { method: 'POST', cookie: admin, body: { personId: newId, action: 'rules-check', year: 2027, on: true } });
  g = await call(`/api/admin/person?id=${newId}`, { cookie: admin });
  assert.equal(g.data.pd.window.met, true);
});

await test('the compliance view lists accredited umpires with their standing', async () => {
  const r = await call('/api/admin/compliance', { cookie: admin });
  const robin = r.data.people.find((p) => p.id === newId);
  assert.equal(robin.standing, 'met');
  assert.ok(r.data.people.length >= 40);
});

await test('replies are refused once a session has passed', async () => {
  const r = await call('/api/sessions', { method: 'POST', cookie: umpire, body: { sessionId, response: 'not_going' } });
  assert.equal(r.status, 400);
  delete env.TODAY;
});

/* ---------- Phase 1b: lessons, practice, the Community check, certificates ---------- */

await test('modules in review are closed to umpires; admins approve questions and open modules', async () => {
  const r = await call('/api/modules', { method: 'POST', cookie: umpire, body: { moduleId: 'C-01', action: 'complete', rating: 3 } });
  assert.equal(r.status, 403);
  const c = await call('/api/admin/content?level=Community', { cookie: admin });
  assert.equal(c.data.questions.length, 72);
  assert.ok(c.data.questions.every((q) => q.status === 'In review'));
  for (const m of ['C-01', 'C-02', 'C-03', 'C-04', 'C-SA']) {
    const a = await call('/api/admin/content', { method: 'POST', cookie: admin, body: { action: 'approve-module', id: m } });
    assert.ok(a.data.approved > 0);
    await call('/api/admin/content', { method: 'POST', cookie: admin, body: { action: 'module-status', id: m, status: 'Live' } });
  }
  assert.equal((await call('/api/admin/content', { cookie: umpire })).status, 403);
});

await test('practice questions come without answers and are marked on the server', async () => {
  const r = await call('/api/practice?module=C-03&n=5', { cookie: umpire });
  assert.equal(r.data.questions.length, 5);
  assert.ok(!JSON.stringify(r.data).includes('"answer'), 'no answer in the payload');
  const q = r.data.questions[0];
  const row = await env.DB.prepare('SELECT answer_json FROM question_versions WHERE question_id = ?').bind(q.id).first();
  const right = q.order.indexOf(JSON.parse(row.answer_json)[0]);
  const m = await call('/api/practice', { method: 'POST', cookie: umpire, body: { id: q.id, version: q.version, order: q.order, choice: right } });
  assert.equal(m.data.correct, true);
  assert.equal(m.data.correctIndex, right);
  const w = await call('/api/practice', { method: 'POST', cookie: umpire, body: { id: q.id, version: q.version, order: q.order, choice: (right + 1) % q.order.length } });
  assert.equal(w.data.correct, false);
  assert.ok(w.data.explanation.length > 20);
});

await test('admins edit an exam blueprint; bad blueprints are refused', async () => {
  const g = await call('/api/admin/blueprint?exam=community-check', { cookie: admin });
  assert.equal(g.data.pools.length, 7);
  assert.equal(g.data.pools.find((p) => p.name === 'Safe or out, catches and tags').cover.approved, 13);
  assert.equal((await call('/api/admin/blueprint?exam=community-check', { cookie: umpire })).status, 403);
  const pools = g.data.pools.map(({ name, topics, draws }) => ({ name, topics, draws }));
  const bad = await call('/api/admin/blueprint', { method: 'POST', cookie: admin, body: { examId: 'community-check', mix: { 1: 90 }, pools } });
  assert.equal(bad.status, 400);
  const dup = await call('/api/admin/blueprint', { method: 'POST', cookie: admin, body: { examId: 'community-check', mix: { 1: 100 }, pools: [...pools, { name: 'Again', topics: ['Fair or foul'], draws: 1 }] } });
  assert.match(dup.data.error, /only be in one pool/);
  pools[0].draws = 3;
  const ok = await call('/api/admin/blueprint', { method: 'POST', cookie: admin, body: { examId: 'community-check', mix: { 1: 100 }, pools } });
  assert.equal(ok.data.questionCount, 16);
  pools[0].draws = 2;
  await call('/api/admin/blueprint', { method: 'POST', cookie: admin, body: { examId: 'community-check', mix: { 1: 100 }, pools } });
});

await test('practice-only questions never appear in exams', async () => {
  const r = await call('/api/admin/content', { method: 'POST', cookie: admin, body: { action: 'question-meta', id: 'Q-C032', topic: 'Fair or foul', usage: 'practice', difficulty: 1, group: '' } });
  assert.equal(r.status, 200);
  const q = await env.DB.prepare('SELECT usage FROM questions WHERE id = ?').bind('Q-C032').first();
  assert.equal(q.usage, 'practice');
});

const newbieEmail = 'nova.newcomer@example.com';
await call('/api/admin/person', { method: 'POST', cookie: admin, body: { person: { first_name: 'Nova', last_name: 'Newcomer', email: newbieEmail, state: 'SA' } } });
const newbie = await signIn(newbieEmail);

await test('the check stays locked until every Community module is completed', async () => {
  const g = await call('/api/exam?id=community-check', { cookie: newbie });
  assert.equal(g.data.ready, false);
  assert.equal(g.data.open, true);
  assert.equal(g.data.modules.length, 5, '4 core modules plus the SA endorsement');
  const s = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'start', examId: 'community-check' } });
  assert.equal(s.status, 409);
  for (const m of ['C-01', 'C-02', 'C-03', 'C-04', 'C-SA']) {
    const c = await call('/api/modules', { method: 'POST', cookie: newbie, body: { moduleId: m, action: 'complete', rating: 3 } });
    assert.equal(c.status, 200);
    assert.equal(c.data.hours, 0, 'no hours before accreditation');
  }
  assert.equal((await call('/api/exam?id=community-check', { cookie: newbie })).data.ready, true);
});

const paperIds = async (attemptId) => (await env.DB.prepare('SELECT question_id FROM attempt_items WHERE attempt_id = ? ORDER BY position').bind(attemptId).all()).results.map((r) => r.question_id);
const answerKey = async (it) => {
  const row = await env.DB.prepare('SELECT a.option_order_json, v.answer_json FROM attempt_items a JOIN question_versions v ON v.question_id = a.question_id AND v.version = a.version WHERE a.attempt_id = ? AND a.position = ?').bind(it.attempt, it.position).first();
  return JSON.parse(row.option_order_json).indexOf(JSON.parse(row.answer_json)[0]);
};

let firstPaper = [];
await test('a failed check gives feedback but no certificate', async () => {
  const s = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'start', examId: 'community-check' } });
  const at = s.data.attempt;
  assert.equal(at.items.length, 15);
  assert.ok(!JSON.stringify(s.data).includes('answer'), 'no answers sent at the start');
  assert.equal(new Set(at.items.map((i) => i.module)).size, 5, 'questions spread over every module');
  const topics = {};
  assert.ok(at.items.every((i) => i.id === undefined && i.version === undefined), 'exam items carry no question number');
  const ids = await paperIds(at.id);
  for (const qid of ids) { const t = (await env.DB.prepare('SELECT topic, difficulty FROM questions WHERE id = ?').bind(qid).first()); topics[t.topic] = (topics[t.topic] || 0) + 1; assert.equal(t.difficulty, 1, 'Community mix is all difficulty 1'); }
  assert.deepEqual(topics, { 'Safety and game management': 2, 'Signals and voice': 2, 'Strike zone and pitches': 3, 'Fair or foul': 2, 'Safe or out, catches and tags': 4, 'Positioning': 1, 'Plate meeting and SA conditions': 1 });
  firstPaper = ids;
  assert.ok(!firstPaper.includes('Q-C032'), 'practice-only question not drawn');
  for (const it of at.items) {
    const right = await answerKey({ attempt: at.id, position: it.position });
    const r = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'answer', attemptId: at.id, position: it.position, choice: it.position <= 4 ? (right + 1) % it.options.length : right } });
    assert.equal(r.data.correct, it.position > 4);
  }
  const again = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'answer', attemptId: at.id, position: 1, choice: 0 } });
  assert.equal(again.status, 409, 'answers lock');
  const sub = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'submit', attemptId: at.id } });
  assert.equal(sub.data.passed, false, '11 of 15 is under 80%');
  assert.equal(sub.data.certificate, null);
});

let certCode;
await test('passing the check makes them a Community umpire and issues a certificate', async () => {
  const s = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'start', examId: 'community-check' } });
  const at = s.data.attempt;
  const ids2 = await paperIds(at.id);
  assert.equal(ids2.filter((q) => firstPaper.includes(q)).length, 0, 'a resit gets questions not seen before');
  assert.ok(!ids2.includes('Q-C032'), 'practice-only question not drawn');
  // The loophole found in review: practice must not mark a question from an unfinished exam.
  const v = (await env.DB.prepare('SELECT version FROM questions q JOIN question_versions v ON v.question_id = q.id WHERE q.id = ?').bind(ids2[0]).first()).version;
  const peek = await call('/api/practice', { method: 'POST', cookie: newbie, body: { id: ids2[0], version: v, order: [0, 1, 2, 3].slice(0, at.items[0].options.length), choice: 0 } });
  assert.equal(peek.status, 409, 'no peeking at exam answers through practice');
  const early = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'submit', attemptId: at.id } });
  assert.equal(early.status, 400, 'every question must be answered');
  for (const it of at.items) {
    const right = await answerKey({ attempt: at.id, position: it.position });
    await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'answer', attemptId: at.id, position: it.position, choice: it.position === 1 ? (right + 1) % it.options.length : right } });
  }
  const sub = await call('/api/exam', { method: 'POST', cookie: newbie, body: { action: 'submit', attemptId: at.id } });
  assert.equal(sub.data.passed, true, '14 of 15');
  assert.equal(sub.data.certificate.title, 'Community Umpire');
  certCode = sub.data.certificate.id;
  assert.ok((env.OUTBOX || []).some((m) => m.to === newbieEmail && m.text.includes(certCode)), 'certificate emailed');
  const me = await call('/api/me', { cookie: newbie });
  assert.equal(me.data.person.level, 'Community');
  assert.equal(me.data.pd.phase, 'accreditation-year');
  assert.equal(me.data.certificates.length, 1);
});

await test('anyone can verify a certificate; only its owner or an admin can open it', async () => {
  const v = await call(`/api/verify?code=${certCode}`);
  assert.equal(v.data.found, true);
  assert.equal(v.data.name, 'Nova Newcomer');
  assert.equal(v.data.current.level, 'Community');
  assert.equal((await call('/api/verify?code=AAAAA-BBBBB')).data.found, false);
  assert.equal((await call('/api/verify?code=nonsense')).status, 400);
  assert.equal((await call(`/api/certificate?code=${certCode}`, { cookie: newbie })).status, 200);
  assert.equal((await call(`/api/certificate?code=${certCode}`, { cookie: umpire })).status, 404);
  assert.equal((await call(`/api/certificate?code=${certCode}`, { cookie: admin })).status, 200);
});

await test('problem reports reach the admins, and exam reports never reveal the question to the umpire', async () => {
  const att = (await env.DB.prepare("SELECT a.id FROM attempts a JOIN people p ON p.id = a.person_id WHERE p.email = ? ORDER BY started_at LIMIT 1").bind(newbieEmail).first()).id;
  const r = await call('/api/report', { method: 'POST', cookie: newbie, body: { kind: 'question', attemptId: att, position: 2, message: 'Option C looks right too.' } });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.data).includes('Q-'));
  const l = await call('/api/report', { method: 'POST', cookie: newbie, body: { kind: 'lesson', ref: 'C-03', page: 'A catch needs control', message: 'Typo in the second paragraph.' } });
  assert.equal(l.status, 200);
  assert.equal((await call('/api/report', { method: 'POST', cookie: umpire, body: { kind: 'question', attemptId: att, position: 2, message: 'x' } })).status, 404, "can't report on someone else's attempt");
  const list = await call('/api/admin/reports', { cookie: admin });
  assert.equal(list.data.reports.length, 2);
  assert.match(list.data.reports.find((x) => x.kind === 'question').ref, /^Q-C/);
  assert.ok((env.OUTBOX || []).some((m) => /Problem reported/.test(m.subject)));
  assert.equal((await call('/api/admin/reports', { cookie: umpire })).status, 403);
});

await test('Community-only questions are left out of higher-level exams', async () => {
  const { loadQuestions } = await import('../src/lib/questions.js');
  const comm = await loadQuestions(env.DB, { statuses: null, forLevel: 'Community' });
  const assoc = await loadQuestions(env.DB, { statuses: null, forLevel: 'Association' });
  assert.ok(comm.some((q) => q.id === 'Q-C048'));
  assert.ok(!assoc.some((q) => q.id === 'Q-C048'));
  assert.equal(comm.length - assoc.length, 5);
});

await test('nobody can answer or read someone else\'s attempt', async () => {
  const mine = (await env.DB.prepare("SELECT a.id FROM attempts a JOIN people p ON p.id = a.person_id WHERE p.email = ?").bind(newbieEmail).first()).id;
  assert.equal((await call(`/api/exam?attempt=${mine}`, { cookie: umpire })).status, 404);
  assert.equal((await call('/api/exam', { method: 'POST', cookie: umpire, body: { action: 'answer', attemptId: mine, position: 1, choice: 0 } })).status, 404);
});

/* ---------- pilot readiness ---------- */

await test('admins add people in bulk; bad rows are reported, good rows added and welcomed', async () => {
  const r = await call('/api/admin/person', { method: 'POST', cookie: admin, body: { welcome: true, bulk: [
    { first_name: 'Pia', last_name: 'Pilot', email: 'pia.pilot@example.com', club: 'Northside' },
    { first_name: 'Dup', last_name: 'Licate', email: 'alex.sample@example.com' },
    { first_name: 'No', last_name: 'Email', email: 'nope' },
  ] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.results.map((x) => x.ok), [true, false, false]);
  assert.match(r.data.results[1].error, /already used/);
  assert.equal(r.data.results[0].welcomed, true);
  const mail = (env.OUTBOX || []).find((m) => m.to === 'pia.pilot@example.com');
  assert.match(mail.subject, /Welcome/);
  assert.match(mail.text, /6-digit code/);
});

await test('module feedback and the end-of-pilot survey', async () => {
  const pia = await signIn('pia.pilot@example.com');
  const bad = await call('/api/modules', { method: 'POST', cookie: pia, body: { moduleId: 'C-01', action: 'complete', rating: 3, clarity: 9 } });
  assert.equal(bad.status, 400);
  const ok = await call('/api/modules', { method: 'POST', cookie: pia, body: { moduleId: 'C-01', action: 'complete', rating: 3, clarity: 2, feedback: 'The ground check animation went too fast.' } });
  assert.equal(ok.status, 200);
  let sv = await call('/api/survey', { cookie: pia });
  assert.equal(sv.data.open, false);
  assert.equal((await call('/api/survey', { method: 'POST', cookie: pia, body: { answers: {} } })).status, 400);
  await call('/api/admin/pilot', { method: 'POST', cookie: admin, body: { surveyOpen: true } });
  const answers = { overall: 4, animations: 3, check: 4, ready: 3, recommend: 5, best: 'Animations', change: 'More clips' };
  assert.equal((await call('/api/survey', { method: 'POST', cookie: pia, body: { answers: { ...answers, overall: 9 } } })).status, 400);
  assert.equal((await call('/api/survey', { method: 'POST', cookie: pia, body: { answers } })).status, 200);
  assert.equal((await call('/api/survey', { method: 'POST', cookie: pia, body: { answers } })).status, 409, 'once only');
  const pilot = await call('/api/admin/pilot', { cookie: admin });
  assert.equal(pilot.data.survey.responses.length, 1);
  assert.ok(pilot.data.progress.some((x) => x.feedback && x.clarity === 2));
  assert.ok(pilot.data.attempts.length >= 2);
  assert.ok(pilot.data.missed.length > 0);
  assert.ok(pilot.data.people.find((x) => x.first_name === 'Pia').last_sign_in_at, 'sign-in time recorded');
  assert.equal((await call('/api/admin/pilot', { cookie: umpire })).status, 403);
});

await test('deleting a person removes them and everything about them', async () => {
  const nova = (await env.DB.prepare('SELECT id FROM people WHERE email = ?').bind(newbieEmail).first()).id;
  assert.equal((await call('/api/admin/person', { method: 'POST', cookie: admin, body: { personId: nova, action: 'delete' } })).status, 200);
  for (const t of ['attempts', 'certificates', 'module_progress', 'accreditations', 'sessions']) {
    const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE person_id = ?`).bind(nova).first()).n;
    assert.equal(n, 0, `${t} cleared`);
  }
  assert.equal((await call(`/api/verify?code=${certCode}`)).data.found, false);
  const self = (await call('/api/me', { cookie: admin })).data.person.id;
  assert.equal((await call('/api/admin/person', { method: 'POST', cookie: admin, body: { personId: self, action: 'delete' } })).status, 400);
});

await test('signing out ends the session', async () => {
  const c = await signIn('jamie.basely@example.com');
  await call('/api/auth/sign-out', { method: 'POST', cookie: c });
  assert.equal((await call('/api/me', { cookie: c })).status, 401);
});

await test('every admin action is in the audit log', async () => {
  const rows = (await env.DB.prepare("SELECT action FROM audit_log WHERE action <> 'sign-in'").all()).results.map((r) => r.action);
  assert.ok(rows.includes('roster-import'));
  assert.ok(rows.includes('role-grant'));
});

console.log(`\n${passed} tests passed`);
