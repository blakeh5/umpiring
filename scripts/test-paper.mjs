// Paper-builder tests: node --no-warnings scripts/test-paper.mjs
import assert from 'node:assert/strict';
import { buildPaper, mixCounts } from '../src/lib/questions.js';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`); };
let k = 0;
const bank = (topic, d, n, group) => Array.from({ length: n }, (_, i) => ({ id: `Q${++k}`, topic, difficulty: d, point_group: group && i < 3 ? group : null }));
const count = (list, f) => list.filter(f).length;

test('mix percentages become whole counts that add up', () => {
  assert.deepEqual(mixCounts({ 1: 15, 2: 75, 3: 10 }, 60), { 1: 9, 2: 45, 3: 6 });
  const c = mixCounts({ 1: 15, 2: 75, 3: 10 }, 15);
  assert.equal(c[1] + c[2] + c[3], 15);
  assert.deepEqual(mixCounts({ 1: 100 }, 15), { 1: 15 });
});

const qs = [...bank('A', 1, 12), ...bank('A', 2, 40), ...bank('A', 3, 10), ...bank('B', 1, 6), ...bank('B', 2, 30, 'same-point'), ...bank('B', 3, 6)];
const pools = [{ name: 'A', topics: ['A'], draws: 36 }, { name: 'B', topics: ['B'], draws: 24 }];
const mix = { 1: 15, 2: 75, 3: 10 };

test('every pool gets exactly its draws and the mix is met', () => {
  for (let i = 0; i < 50; i++) {
    const r = buildPaper({ questions: qs, pools, mix });
    assert.equal(r.ok, true);
    assert.equal(r.paper.length, 60);
    assert.equal(count(r.paper, (q) => q.topic === 'A'), 36);
    assert.equal(count(r.paper, (q) => q.difficulty === 1), 9);
    assert.equal(count(r.paper, (q) => q.difficulty === 2), 45);
    assert.equal(count(r.paper, (q) => q.difficulty === 3), 6);
    assert.equal(new Set(r.paper.map((q) => q.id)).size, 60, 'no duplicates');
  }
});

test('never two questions from the same point group', () => {
  for (let i = 0; i < 50; i++) assert.ok(count(buildPaper({ questions: qs, pools, mix }).paper, (q) => q.point_group === 'same-point') <= 1);
});

test('unseen questions come first, then the ones seen longest ago', () => {
  const small = [...bank('C', 1, 8)];
  const p = [{ name: 'C', topics: ['C'], draws: 4 }];
  const first = buildPaper({ questions: small, pools: p, mix: { 1: 100 } }).paper;
  const seen = new Map(first.map((q) => [q.id, '2027-01-01']));
  const second = buildPaper({ questions: small, pools: p, mix: { 1: 100 }, seen }).paper;
  assert.equal(second.filter((q) => seen.has(q.id)).length, 0, 'second paper is all new');
  second.forEach((q) => seen.set(q.id, '2027-02-01'));
  first.slice(0, 2).forEach((q) => seen.set(q.id, '2026-12-01'));
  const third = buildPaper({ questions: small, pools: p, mix: { 1: 100 }, seen }).paper;
  assert.deepEqual(third.map((q) => q.id).sort(), first.map((q) => q.id).sort(), 'repeats are the oldest-seen');
});

test('an unseen question one difficulty away beats a repeat', () => {
  const b = [...bank('D', 1, 2), ...bank('D', 2, 2)];
  const seen = new Map(b.filter((q) => q.difficulty === 1).map((q) => [q.id, '2027-01-01']));
  const r = buildPaper({ questions: b, pools: [{ name: 'D', topics: ['D'], draws: 2 }], mix: { 1: 100 }, seen });
  assert.equal(count(r.paper, (q) => q.difficulty === 2), 2);
});

test('a pool that can\'t be filled is reported by name', () => {
  const r = buildPaper({ questions: bank('E', 1, 2), pools: [{ name: 'Fair or foul', topics: ['E'], draws: 3 }], mix: { 1: 100 } });
  assert.equal(r.ok, false);
  assert.equal(r.short, 'Fair or foul');
});

console.log(`\n${passed} passed`);
