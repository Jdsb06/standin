import test from 'node:test';
import assert from 'node:assert/strict';
import { solve } from '../public/engine/solver.js';
import { audit } from '../public/engine/audit.js';
import { clash } from '../public/engine/rules.js';
import { team, assignments } from '../public/engine/sample.js';

test('sample rota starts valid', () => {
  assert.deepEqual(audit(team, assignments), []);
});

test('overnight shift blocks an early start', () => {
  const night = { day: 0, start: '22:00', end: '06:00' };
  const morning = { day: 1, start: '08:00', end: '12:00' };
  assert.equal(clash(night, morning, { minRestHours: 8 }), 'too little rest');
  assert.equal(clash(night, morning, { minRestHours: 2 }), null);
});

function random(seed) {
  let x = seed;
  return (n) => { x = (x * 48271) % 2147483647; return x % n; };
}

/** Every possible rota, keeping the best (uncovered, changes). */
function bruteForce(t, start, ctx) {
  let best = [Infinity, Infinity];
  const current = {};
  const walk = (i) => {
    if (i === t.shifts.length) {
      if (audit(t, current, ctx).some((p) => p.type !== 'uncovered')) return;
      const uncovered = t.shifts.filter((s) => !current[s.id]).length;
      const changes = t.shifts.filter((s) => current[s.id] && current[s.id] !== start[s.id]).length;
      if (uncovered < best[0] || (uncovered === best[0] && changes < best[1])) best = [uncovered, changes];
      return;
    }
    const id = t.shifts[i].id;
    for (const p of t.people) { current[id] = p.id; walk(i + 1); }
    delete current[id];
    walk(i + 1);
  };
  walk(0);
  return best;
}

test('matches exhaustive search on 400 random small rotas', () => {
  let checked = 0;
  let chains = 0;
  for (let seed = 1; checked < 400; seed += 1) {
    const r = random(seed * 7919);
    const people = Array.from({ length: 4 }, (_, i) => ({
      id: `p${i}`, name: `P${i}`, maxShifts: 1 + r(3),
      roles: r(3) === 0 ? ['a'] : r(2) ? ['b'] : ['a', 'b'],
      unavailableDays: r(3) === 0 ? [r(3)] : [],
    }));
    const t = {
      rules: { onePerDay: r(2) === 0, minRestHours: r(2) ? 12 : 0 },
      people,
      shifts: Array.from({ length: 6 }, (_, i) => ({
        id: `s${i}`, day: r(3), role: r(2) ? 'a' : 'b',
        ...[{ start: '06:00', end: '10:00' }, { start: '14:00', end: '18:00' }, { start: '22:00', end: '05:00' }][r(3)],
      })),
    };
    // Build a valid starting rota greedily.
    const start = {};
    for (const s of t.shifts) {
      const offset = r(4);
      for (let k = 0; k < 4; k += 1) {
        const p = people[(k + offset) % 4];
        start[s.id] = p.id;
        if (!audit(t, start).some((x) => x.type !== 'uncovered')) break;
        delete start[s.id];
      }
    }
    const held = Object.keys(start);
    if (held.length < 3) continue;
    const sid = held[r(held.length)];
    const ctx = { absent: new Set([`${start[sid]}|${sid}`]), declined: new Set() };
    const result = solve(t, start, ctx);
    const uncovered = result.uncovered.length;
    const changes = result.changes.filter((c) => c.to).length;
    assert.deepEqual([uncovered, changes], bruteForce(t, start, ctx), `seed ${seed}`);
    assert.deepEqual(audit(t, result.assignments, ctx).filter((p) => p.type !== 'uncovered'), [], `seed ${seed}`);
    if (changes > 1) chains += 1;
    checked += 1;
  }
  assert.ok(chains > 10, `only ${chains} cases needed a chain`);
});
