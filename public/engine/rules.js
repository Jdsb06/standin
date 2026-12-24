// The hard rules. The solver and the auditor both read the rota through these
// helpers for time arithmetic, but the auditor re-checks every rule on its own.

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Start and end of a shift in minutes from Monday 00:00. Overnight shifts wrap. */
export function span(shift) {
  const mins = (t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  const base = shift.day * 1440;
  const start = base + mins(shift.start);
  let end = base + mins(shift.end);
  if (end <= start) end += 1440;
  return [start, end];
}

/** True when one person cannot work both shifts (overlap, too little rest, or same day). */
export function clash(a, b, rules) {
  const [as, ae] = span(a);
  const [bs, be] = span(b);
  const gap = as >= be ? as - be : bs >= ae ? bs - ae : -1;
  if (gap < 0) return 'overlaps';
  if (rules.onePerDay && a.day === b.day) return 'same day';
  if (gap < (rules.minRestHours ?? 0) * 60) return 'too little rest';
  return null;
}

/** Why this person can never take this shift, whatever else changes. */
export function blocker(person, shift, ctx = {}) {
  if (ctx.absent?.has(`${person.id}|${shift.id}`)) return 'has dropped this shift';
  if (ctx.declined?.has(`${person.id}|${shift.id}`)) return 'said no to this shift';
  if (ctx.released?.has(`${person.id}|${shift.id}`)) return 'agreed to hand this shift over';
  if (!person.roles.includes(shift.role)) return `is not trained as ${shift.role}`;
  if (person.unavailableDays?.includes(shift.day)) return `is not available on ${DAYS[shift.day]}`;
  return null;
}

export function label(shift) {
  return `${DAYS[shift.day]} ${shift.start}-${shift.end} ${shift.role}`;
}
