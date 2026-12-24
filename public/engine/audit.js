// Independent check of a proposed rota. Deliberately does not use the solver's
// bookkeeping: it recomputes every rule from the finished assignment.

import { blocker, clash, label } from './rules.js';

export function audit(team, assignments, ctx = {}) {
  const problems = [];
  const people = new Map(team.people.map((p) => [p.id, p]));
  for (const shift of team.shifts) {
    const pid = assignments[shift.id];
    if (!pid) { problems.push({ type: 'uncovered', shiftId: shift.id, text: `${label(shift)} has nobody` }); continue; }
    const person = people.get(pid);
    if (!person) { problems.push({ type: 'unknown', shiftId: shift.id, text: `${label(shift)} is given to someone not on the team` }); continue; }
    const why = blocker(person, shift, ctx);
    if (why) problems.push({ type: 'blocked', shiftId: shift.id, text: `${person.name} ${why} (${label(shift)})` });
  }
  for (const person of team.people) {
    const mine = team.shifts.filter((s) => assignments[s.id] === person.id);
    if (mine.length > person.maxShifts) {
      problems.push({ type: 'overload', personId: person.id, text: `${person.name} has ${mine.length} shifts, limit ${person.maxShifts}` });
    }
    for (let i = 0; i < mine.length; i += 1) {
      for (let j = i + 1; j < mine.length; j += 1) {
        const why = clash(mine[i], mine[j], team.rules);
        if (why) problems.push({ type: 'clash', personId: person.id, text: `${person.name}: ${label(mine[i])} and ${label(mine[j])}, ${why}` });
      }
    }
  }
  return problems;
}
