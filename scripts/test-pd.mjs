// Rules-engine tests for ongoing training: node --no-warnings scripts/test-pd.mjs
import assert from 'node:assert/strict';
import { pdStatus, trainingYear } from '../src/lib/pd.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`); };
const assoc = [{ level: 'Association', accredited_on: '2026-09-01' }];
const e = (date, hours) => ({ date, hours });

test('training years run 1 July to 30 June', () => {
  assert.equal(trainingYear('2026-06-30'), 2025);
  assert.equal(trainingYear('2026-07-01'), 2026);
  assert.equal(trainingYear('2027-03-31'), 2026);
});

test("Blake's example: accredited 1 Sep 2026, first window 2027/28 + 2028/29, expires 30 Jun 2029", () => {
  const s = pdStatus({ accreditations: assoc, today: '2026-12-02' });
  assert.equal(s.phase, 'accreditation-year');
  assert.equal(s.window.start, 2027);
  assert.equal(s.expiresOn, '2029-06-30');
  const t = pdStatus({ accreditations: assoc, today: '2027-08-01' });
  assert.equal(t.phase, 'in-window');
  assert.equal(t.window.required, 8);
});

test('existing umpires with no date start their first window on 1 July 2027', () => {
  const s = pdStatus({ accreditations: [{ level: 'State', accredited_on: null }], today: '2026-12-02' });
  assert.equal(s.window.start, 2027);
  const old = pdStatus({ accreditations: [{ level: 'Community', accredited_on: '2019-10-01' }], today: '2026-12-02' });
  assert.equal(old.window.start, 2027);
  assert.equal(old.window.required, 2);
});

test('an admin can set a different first window', () => {
  const s = pdStatus({ accreditations: assoc, windowStart: 2026, today: '2026-12-02' });
  assert.equal(s.phase, 'in-window');
  assert.equal(s.expiresOn, '2028-06-30');
});

test('hours in the accreditation year do not count', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-02-01', 4), e('2027-08-01', 3)], today: '2027-09-01' });
  assert.equal(s.window.hours, 3);
});

test('meeting hours and both checks renews; the next window starts empty', () => {
  const s = pdStatus({
    accreditations: assoc, entries: [e('2027-08-01', 4), e('2028-08-01', 4), e('2029-08-01', 2)],
    checks: [2027, 2028], updateYears: [2027, 2028], today: '2029-08-15',
  });
  assert.equal(s.previous.metAtEnd, true);
  assert.equal(s.phase, 'in-window');
  assert.equal(s.window.start, 2029);
  assert.equal(s.window.hours, 2, 'hours after a met window count to the new window');
  assert.equal(s.effective, 'Association');
});

test('hours alone are not enough at Association: the rules check is needed', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 8)], checks: [2028], updateYears: [2027, 2028], today: '2029-08-01' });
  assert.equal(s.phase, 'grace');
  assert.deepEqual(s.previous.checkYears, [2027, 2028]);
});

test('a year with no published rules update needs no check', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 8)], checks: [2028], updateYears: [2028], today: '2029-08-01' });
  assert.equal(s.phase, 'in-window');
});

test('Community needs 2 hours and no check', () => {
  const s = pdStatus({ accreditations: [{ level: 'Community', accredited_on: '2026-10-01' }], entries: [e('2028-01-10', 2)], updateYears: [2027, 2028], today: '2029-07-02' });
  assert.equal(s.previous.metAtEnd, true);
});

test('grace period: still accredited, grace hours go to the closed window only', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 6), e('2029-07-20', 1)], checks: [2027, 2028], updateYears: [2027, 2028], today: '2029-08-01' });
  assert.equal(s.phase, 'grace');
  assert.equal(s.effective, 'Association');
  assert.equal(s.expiresOn, '2029-09-30');
  assert.equal(s.previous.hours, 7);
  assert.equal(s.window.hours, 0, 'grace hours must not also count toward the new window');
});

test('grace hours that complete the window renew it, with no surplus carried', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 6), e('2029-08-10', 4)], checks: [2027, 2028], updateYears: [2027, 2028], today: '2029-08-20' });
  assert.equal(s.phase, 'in-window');
  assert.equal(s.previous.metByGrace, true);
  assert.equal(s.window.hours, 0);
});

test('short on 1 October: drops to Community when 2+ hours were done', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 3)], checks: [2027, 2028], updateYears: [2027, 2028], today: '2029-10-01' });
  assert.equal(s.phase, 'dropped');
  assert.equal(s.effective, 'Community');
  assert.equal(s.held, 'Association');
});

test('short of even 2 hours: lapsed', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 1)], today: '2029-10-01' });
  assert.equal(s.effective, 'Lapsed');
});

test('making up the hours restores the level; only the shortfall is taken', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 3), e('2029-11-01', 3), e('2029-12-01', 3)], checks: [2027, 2028], updateYears: [2027, 2028], today: '2030-01-10' });
  assert.equal(s.previous.restoredOn, '2029-12-01');
  assert.equal(s.phase, 'in-window');
  assert.equal(s.effective, 'Association');
  assert.equal(s.window.hours, 0, 'the 6 make-up hours covered a 5-hour shortfall; none spill into the new window');
});

test('later hours count to the new window once the shortfall is covered', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 3), e('2029-11-01', 5), e('2030-02-01', 2)], checks: [2027, 2028], updateYears: [2027, 2028], today: '2030-03-01' });
  assert.equal(s.effective, 'Association');
  assert.equal(s.window.hours, 2);
});

test('upgrading starts a new accreditation year', () => {
  const s = pdStatus({ accreditations: [{ level: 'Community', accredited_on: '2026-10-01' }, { level: 'Association', accredited_on: '2028-09-01' }], today: '2028-12-01' });
  assert.equal(s.phase, 'accreditation-year');
  assert.equal(s.window.start, 2029);
  assert.equal(s.expiresOn, '2031-06-30');
});

test('standing: behind when hours trail the time gone', () => {
  const s = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 1)], today: '2028-07-01' });
  assert.equal(s.standing, 'behind');
  const t = pdStatus({ accreditations: assoc, entries: [e('2027-08-01', 5)], today: '2028-07-01' });
  assert.equal(t.standing, 'on-track');
});

console.log(`\n${passed} passed`);
