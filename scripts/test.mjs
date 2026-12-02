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
