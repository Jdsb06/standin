import { Agent } from './engine/agent.js';
import { audit } from './engine/audit.js';
import { DAYS, label, span } from './engine/rules.js';
import * as sample from './engine/sample.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
};

let data = { team: sample.team, assignments: sample.assignments };
let agent;
let model = null;
let last = null;

// The demo week starts on a Monday, so "today" means the visitor's weekday.
const today = (new Date().getDay() + 6) % 7;

async function askModel(message, context) {
  const sender = agent.name(context.senderId);
  const response = await fetch('api/interpret', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message, sender, today: DAYS[context.today], waiting: context.pendingFor.includes(context.senderId),
      names: context.team.people.map((p) => p.name),
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
}

function start() {
  agent = new Agent(data.team, data.assignments, { interpret: model ? askModel : undefined, today });
  last = null;
  $('sender').replaceChildren(...data.team.people.map((p) => el('option', { value: p.id }, p.name)));
  $('json').value = JSON.stringify(data, null, 1);
  render();
}

function renderRota() {
  const { team } = data;
  const rows = new Map();
  for (const s of team.shifts) {
    const key = `${s.role} ${s.start}-${s.end}`;
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(s);
  }
  const head = el('tr', {}, el('th'), ...DAYS.map((d) => el('th', { scope: 'col' }, d)));
  const body = [...rows].map(([key, shifts]) => el('tr', {},
    el('th', { scope: 'row' }, el('b', {}, shifts[0].role), el('small', {}, `${shifts[0].start}-${shifts[0].end}`)),
    ...DAYS.map((_, day) => el('td', {}, ...shifts.filter((s) => s.day === day).sort((a, b) => span(a)[0] - span(b)[0]).map(cell)))));
  $('rota').replaceChildren(head, ...body);
}

function cell(shift) {
  const was = agent.assignments[shift.id] ?? null;
  const change = agent.plan?.changes.find((c) => c.shiftId === shift.id);
  if (!change) return el('div', { className: was ? 'slot' : 'slot gap' }, was ? agent.name(was) : 'nobody');
  if (!change.to) return el('div', { className: 'slot gap' }, was ? el('s', {}, agent.name(was)) : null, ' nobody');
  const agreed = agent.confirmed[shift.id] === change.to;
  return el('div', { className: `slot ${agreed ? 'ok' : 'new'}` }, was ? el('s', {}, agent.name(was)) : null, ` ${agent.name(change.to)}`);
}

function renderPlan(plan) {
  const out = [];
  const moved = plan.changes.filter((c) => c.to).length;
  out.push(el('h3', {}, plan.uncovered.length
    ? `${moved} change(s). ${plan.uncovered.length} shift(s) cannot be covered.`
    : `Every shift covered with ${moved} change(s).`));
  out.push(el('p', { className: 'audit' }, plan.problems.length
    ? `Audit failed: ${plan.problems.map((p) => p.text).join('; ')}`
    : '✓ Audit passed: skills, days off, rest, one shift a day, shift limits.'));

  const waiting = agent.pending();
  for (const m of plan.messages) {
    out.push(el('div', { className: 'ask' },
      el('p', {}, m.text),
      el('div', {},
        el('button', { onclick: () => act(() => agent.answer(m.to, true)) }, `${agent.name(m.to)} says yes`),
        el('button', { className: 'quiet', onclick: () => act(() => agent.answer(m.to, false)) }, 'says no'),
        el('button', { className: 'quiet', onclick: (e) => navigator.clipboard?.writeText(m.text).then(() => { e.target.textContent = 'Copied'; }) }, 'Copy message'))));
  }

  for (const gap of plan.gaps) {
    out.push(el('div', { className: 'why' },
      el('b', {}, `Why nobody can take ${label(agent.shift(gap.shiftId))}`),
      el('ul', {}, ...gap.reasons.map((r) => el('li', {}, `${agent.name(r.personId)} ${r.reason}`)))));
  }
  if (plan.gaps.length) {
    out.push(el('p', {}, plan.favours.length
      ? `One favour that would help: ${plan.favours.slice(0, 3).map((f) => `ask ${agent.name(f.personId)} to ${f.ask}${f.day === undefined ? '' : ` on ${DAYS[f.day]}`}`).join(', or ')}.`
      : 'No single extra shift or freed day would fix this. You need another person.'));
  }
  out.push(el('button', {
    className: 'apply', disabled: !agent.canApply(),
    onclick: () => { if (agent.apply()) { last = { type: 'done' }; render(); } },
  }, waiting.length ? `Waiting for ${plan.messages.length} answer(s)` : 'Apply to rota'));
  return out;
}

function render() {
  renderRota();
  let out = [];
  if (last?.type === 'question') out = [el('p', { className: 'question' }, last.text)];
  else if (last?.type === 'done') {
    const open = audit(data.team, agent.assignments).filter((p) => p.type === 'uncovered').length;
    out = [el('p', { className: 'question' }, `Rota updated. ${open ? `${open} shift(s) still have nobody.` : 'Every shift has someone.'}`)];
  }
  if (agent.plan && last?.type !== 'done') out.push(...renderPlan(agent.plan));
  if (!out.length) out = [el('p', { className: 'hint' }, 'Send a message as someone on the rota, or try an example.')];
  $('output').replaceChildren(...out);
  $('trace').replaceChildren(...agent.trace.map((t) => el('li', {}, el('b', {}, t.step), ` ${t.detail}`)));
}

function act(step) {
  last = step();
  render();
}

async function send(message, senderId) {
  $('form').querySelector('button').disabled = true;
  try {
    last = await agent.receive(message, senderId);
    render();
  } finally {
    $('form').querySelector('button').disabled = false;
  }
}

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('message').value.trim();
  if (!message) return;
  $('message').value = '';
  send(message, $('sender').value);
});

const examples = [
  ['bilal', "I can't cook on Tuesday"],
  ['bilal', "I'm sick, can't cook on Thursday or Saturday"],
  ['divya', "Sorry, I can't make it"],
  ['asha', "Chen can't do Sunday"],
];
$('chips').replaceChildren(...examples.map(([who, text]) => el('button', {
  className: 'chip', type: 'button',
  onclick: () => { data = { team: sample.team, assignments: sample.assignments }; start(); $('sender').value = who; send(text, who); },
}, text)));

$('reset').addEventListener('click', () => { data = { team: sample.team, assignments: sample.assignments }; start(); });

$('load').addEventListener('click', () => {
  $('load-error').textContent = '';
  try {
    const next = JSON.parse($('json').value);
    check(next);
    data = next;
    start();
  } catch (error) {
    $('load-error').textContent = error.message;
  }
});

function check({ team, assignments }) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!team?.people?.length || !team.shifts?.length || !assignments) throw new Error('Need team.people, team.shifts and assignments.');
  if (team.people.length > 30 || team.shifts.length > 80) throw new Error('This demo handles up to 30 people and 80 shifts.');
  team.rules ??= {};
  for (const p of team.people) {
    if (!p.id || !p.name || !Array.isArray(p.roles) || !Number.isInteger(p.maxShifts)) throw new Error('Each person needs id, name, roles and maxShifts.');
  }
  for (const s of team.shifts) {
    if (!s.id || !s.role || !(s.day >= 0 && s.day <= 6) || !time.test(s.start) || !time.test(s.end)) throw new Error('Each shift needs id, day 0-6, start, end and role.');
  }
  const broken = audit(team, assignments).filter((p) => p.type !== 'uncovered');
  if (broken.length) throw new Error(`This rota already breaks a rule: ${broken[0].text}`);
}

fetch('api/health').then((r) => (r.ok ? r.json() : null)).catch(() => null).then((health) => {
  model = health?.model ?? null;
  $('mode').textContent = model ? `messages read by ${model}` : 'messages read by built-in rules (no model configured)';
  start();
});
