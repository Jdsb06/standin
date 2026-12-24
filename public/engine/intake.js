// Turns a chat message into a structured query, then resolves the query against
// the rota. A language model may produce the query; only resolve() may turn it
// into shifts, so a model can never pick who covers or invent a shift.

import { DAYS, label, span } from './rules.js';

const DAY_WORDS = [
  ['monday', 'mon'], ['tuesday', 'tue', 'tues'], ['wednesday', 'wed'], ['thursday', 'thu', 'thurs'],
  ['friday', 'fri'], ['saturday', 'sat'], ['sunday', 'sun'],
];
const CANT = /\b(can'?t|cannot|can not|won'?t|unable|not able|sick|ill|fever|miss|drop|cancel|swap|not (coming|going to make))\b/i;
const NO = /^\s*(no\b|nope\b|sorry\b|can'?t\b|cannot\b|not this)/i;
const YES = /^\s*(yes\b|yeah\b|yep\b|sure\b|ok\b|okay\b|fine\b|i can\b|will do\b|count me in\b)/i;

const words = (text) => text.toLowerCase().replace(/[’]/g, "'");
const hasWord = (text, word) => new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(text);

/** Rule-based reading of a message. Used when no model is configured. */
export function parse(message, { team, senderId, today = 0, pendingFor = [] }) {
  const text = words(message);
  if (pendingFor.includes(senderId)) {
    if (NO.test(text)) return { type: 'reply', answer: 'no' };
    if (YES.test(text)) return { type: 'reply', answer: 'yes' };
  }
  const named = team.people.filter((p) => hasWord(text, p.name.toLowerCase())).map((p) => p.name);
  const days = [];
  DAY_WORDS.forEach((forms, i) => { if (forms.some((f) => hasWord(text, f))) days.push(i); });
  if (hasWord(text, 'today') || hasWord(text, 'tonight')) days.push(today);
  if (hasWord(text, 'tomorrow')) days.push((today + 1) % 7);
  if (hasWord(text, 'weekend')) days.push(5, 6);
  const part = /\bmorning\b/.test(text) ? 'morning' : /\bafternoon\b/.test(text) ? 'afternoon'
    : /\b(evening|night|tonight)\b/.test(text) ? 'evening' : null;
  const all = /\b(all (week|my shifts)|whole week|this week)\b/.test(text);
  if (!CANT.test(text)) return { type: 'unclear' };
  return { type: 'absence', personName: named.length === 1 ? named[0] : null, days: [...new Set(days)], part, all };
}

function partOf(shift) {
  const hour = Math.floor((span(shift)[0] % 1440) / 60);
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
}

/** Match a query to real shifts, or return the question to ask. */
export function resolve(query, { team, assignments, senderId }) {
  if (query.type === 'reply') return query;
  if (query.type !== 'absence') {
    return { type: 'question', text: 'I could not tell what changed. Who cannot work, and on which day?' };
  }
  const person = query.personName
    ? team.people.find((p) => p.name.toLowerCase() === String(query.personName).toLowerCase())
    : team.people.find((p) => p.id === senderId);
  if (!person) return { type: 'question', text: 'Who is this about? Use the name as it appears on the rota.' };

  let mine = team.shifts.filter((s) => assignments[s.id] === person.id);
  if (mine.length === 0) return { type: 'question', text: `${person.name} has no shifts on this rota.` };
  const list = () => mine.map(label).join(', ');
  const days = (query.days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (!query.all) {
    if (days.length === 0 && !query.part && mine.length > 1) {
      return { type: 'question', personId: person.id, text: `Which shift, ${person.name}? You have ${list()}.` };
    }
    const match = mine.filter((s) => (days.length === 0 || days.includes(s.day)) && (!query.part || partOf(s) === query.part));
    if (match.length === 0) {
      const when = [...days.map((d) => DAYS[d]), query.part].filter(Boolean).join(' ');
      return { type: 'question', personId: person.id, text: `${person.name} has nothing on ${when}. Their shifts: ${list()}.` };
    }
    mine = match;
  }
  return { type: 'absence', personId: person.id, shiftIds: mine.map((s) => s.id) };
}
