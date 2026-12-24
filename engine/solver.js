// Minimal-change repair. Lexicographic objective:
//   1. fewest shifts left uncovered
//   2. fewest shifts that change hands
//   3. fewest people asked against a stated preference, then the fairest load
// Exact branch and bound: an open shift is offered to each eligible person; if
// taking it breaks a rule for them, they must give up the shifts that cause it,
// and those become open shifts in turn.

import { blocker, clash } from './rules.js';

export function solve(team, assignments, options = {}) {
  const { absent = new Set(), declined = new Set(), released = new Set(), locked = {}, maxNodes = 200_000 } = options;
  const ctx = { absent, declined, released };
  const gone = (key) => absent.has(key) || released.has(key);
  const shifts = new Map(team.shifts.map((s) => [s.id, s]));
  const people = new Map(team.people.map((p) => [p.id, p]));

  const current = { ...assignments, ...locked };
  const fixed = new Set(Object.keys(locked));
  const open = [];
  for (const s of team.shifts) {
    const holder = current[s.id];
    if (!holder) open.push(s.id);
    else if (!fixed.has(s.id) && gone(`${holder}|${s.id}`)) open.push(s.id);
  }
  // A locked (already agreed) change can push out another shift of the same person.
  for (const [sid, pid] of Object.entries(locked)) {
    for (const s of team.shifts) {
      if (s.id !== sid && current[s.id] === pid && !fixed.has(s.id) && !open.includes(s.id)
        && clash(shifts.get(sid), s, team.rules)) open.push(s.id);
    }
  }
  for (const sid of open) delete current[sid];

  const held = new Map(team.people.map((p) => [p.id, new Set()]));
  for (const [sid, pid] of Object.entries(current)) held.get(pid)?.add(sid);

  const changed = new Set();
  let best = null;
  let nodes = 0;
  let exhausted = false;

  function score(uncovered) {
    let changes = 0;
    let dislikes = 0;
    for (const s of team.shifts) {
      const now = current[s.id];
      if (now && now !== assignments[s.id]) {
        changes += 1;
        if (people.get(now).prefersNot?.includes(s.day)) dislikes += 1;
      }
    }
    let load = 0;
    for (const set of held.values()) load += set.size * set.size;
    return [uncovered.length, changes, dislikes, load];
  }

  const better = (a, b) => {
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
  };

  /** Sets of shifts `person` could give up so that they can take `shift`. */
  function releases(person, shift) {
    const mine = [...held.get(person.id)];
    const forced = mine.filter((id) => clash(shifts.get(id), shift, team.rules));
    if (forced.some((id) => fixed.has(id) || changed.has(id))) return [];
    const over = mine.length - forced.length + 1 - person.maxShifts;
    if (over <= 0) return [forced];
    const spare = mine.filter((id) => !forced.includes(id) && !fixed.has(id) && !changed.has(id));
    const out = [];
    const pick = (from, chosen) => {
      if (chosen.length === over) { out.push([...forced, ...chosen]); return; }
      for (let i = from; i < spare.length; i += 1) pick(i + 1, [...chosen, spare[i]]);
    };
    pick(0, []);
    return out;
  }

  function search(queue, uncovered, changes) {
    nodes += 1;
    if (nodes > maxNodes) { exhausted = true; return; }
    if (best) {
      const [u, c] = best.score;
      if (uncovered.length > u) return;
      // Every queued shift is either covered (one more change) or uncovered.
      if (uncovered.length === u && changes + queue.length > c) return;
    }
    if (queue.length === 0) {
      const s = score(uncovered);
      if (!best || better(s, best.score)) {
        best = { score: s, assignments: { ...current }, uncovered: [...uncovered] };
      }
      return;
    }
    const [sid, ...rest] = queue;
    const shift = shifts.get(sid);
    const candidates = team.people
      .filter((p) => !blocker(p, shift, ctx) && p.id !== assignments[sid])
      .sort((a, b) => held.get(a.id).size - held.get(b.id).size);

    // Giving a released shift back to its original holder is never useful:
    // they released it because they cannot keep it.
    for (const person of candidates) {
      for (const give of releases(person, shift)) {
        for (const id of give) { held.get(person.id).delete(id); delete current[id]; changed.add(id); }
        current[sid] = person.id;
        held.get(person.id).add(sid);
        changed.add(sid);
        search([...give, ...rest], uncovered, changes + 1);
        changed.delete(sid);
        held.get(person.id).delete(sid);
        delete current[sid];
        for (const id of give) { held.get(person.id).add(id); current[id] = person.id; changed.delete(id); }
      }
    }
    // Leave it uncovered.
    changed.add(sid);
    search(rest, [...uncovered, sid], changes);
    changed.delete(sid);
  }

  search(open, [], Object.keys(locked).filter((k) => locked[k] !== assignments[k]).length);

  if (!best) return { assignments: current, uncovered: open, changes: [], nodes, complete: false };
  const changes = team.shifts
    .filter((s) => (best.assignments[s.id] ?? null) !== (assignments[s.id] ?? null))
    .map((s) => ({ shiftId: s.id, from: assignments[s.id] ?? null, to: best.assignments[s.id] ?? null }));
  return { assignments: best.assignments, uncovered: best.uncovered, changes, nodes, complete: !exhausted };
}

/** For an uncovered shift: who is ruled out, and why. */
export function explain(team, assignments, shiftId, options = {}) {
  const shift = team.shifts.find((s) => s.id === shiftId);
  const ctx = { absent: options.absent, declined: options.declined, released: options.released };
  return team.people.map((person) => {
    let reason = blocker(person, shift, ctx);
    if (!reason) {
      const mine = team.shifts.filter((s) => assignments[s.id] === person.id && s.id !== shiftId);
      const hit = mine.find((s) => clash(s, shift, team.rules));
      if (hit) reason = `already works a shift that ${clash(hit, shift, team.rules) === 'same day' ? 'day' : 'clashes'}`;
      else if (mine.length >= person.maxShifts) reason = `is at their limit of ${person.maxShifts} shifts`;
      else reason = 'could only take it by leaving another shift uncovered';
    }
    return { personId: person.id, reason };
  });
}

/** Single favours that would let every shift be covered. */
export function unlocks(team, assignments, options = {}) {
  const found = [];
  const base = solve(team, assignments, options);
  if (base.uncovered.length === 0) return found;
  for (const person of team.people) {
    const tries = [{ ask: 'work one extra shift', patch: { maxShifts: person.maxShifts + 1 } }];
    for (const day of person.unavailableDays ?? []) {
      tries.push({ ask: 'free up', day, patch: { unavailableDays: person.unavailableDays.filter((d) => d !== day) } });
    }
    for (const t of tries) {
      const relaxed = { ...team, people: team.people.map((p) => (p.id === person.id ? { ...p, ...t.patch } : p)) };
      const result = solve(relaxed, assignments, { ...options, maxNodes: 40_000 });
      if (result.uncovered.length < base.uncovered.length) {
        found.push({ personId: person.id, ask: t.ask, day: t.day, leftUncovered: result.uncovered.length });
      }
    }
  }
  return found.sort((a, b) => a.leftUncovered - b.leftUncovered);
}
