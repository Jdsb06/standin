// Demo data: an invented community kitchen. No real people.

const roles = { cook: ['cook'], helper: ['helper'], both: ['cook', 'helper'] };
const p = (id, name, kind, maxShifts, unavailableDays = [], prefersNot = []) =>
  ({ id, name, roles: roles[kind], maxShifts, unavailableDays, prefersNot });

export const team = {
  name: 'Community kitchen (demo data)',
  rules: { minRestHours: 10, onePerDay: true },
  people: [
    p('asha', 'Asha', 'both', 2),
    p('bilal', 'Bilal', 'cook', 4, [6]),
    p('chen', 'Chen', 'helper', 4, [0]),
    p('divya', 'Divya', 'both', 2, [5]),
    p('emil', 'Emil', 'helper', 3, [], [6]),
    p('farah', 'Farah', 'cook', 3, [1, 2]),
  ],
  shifts: [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [
    { id: `c${day}`, day, start: '17:00', end: '21:00', role: 'cook' },
    { id: `h${day}`, day, start: '17:00', end: '21:00', role: 'helper' },
  ]),
};

export const assignments = {
  c0: 'asha', h0: 'emil',
  c1: 'bilal', h1: 'chen',
  c2: 'divya', h2: 'asha',
  c3: 'bilal', h3: 'chen',
  c4: 'farah', h4: 'divya',
  c5: 'bilal', h5: 'emil',
  c6: 'farah', h6: 'chen',
};
