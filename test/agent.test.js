import test from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../public/engine/agent.js';
import { audit } from '../public/engine/audit.js';
import { team, assignments } from '../public/engine/sample.js';

const fresh = (options) => new Agent(team, assignments, options);

test('asks which shift when the message does not say', async () => {
  const out = await fresh().receive("I can't make it, sorry", 'bilal');
  assert.equal(out.type, 'question');
  assert.match(out.text, /Which shift/);
});

test('full loop: absence, refusal, replan, confirm, apply', async () => {
  const agent = fresh();
  const first = await agent.receive("I'm sick, can't cook on Thursday", 'bilal');
  assert.equal(first.type, 'plan');
  assert.equal(first.plan.problems.length, 0);
  assert.equal(agent.apply(), false, 'cannot apply before people agree');

  const ask = agent.plan.messages[0];
  await agent.receive('no sorry', ask.to);
  assert.ok(!agent.plan.changes.some((c) => ask.shiftIds.includes(c.shiftId) && c.to === ask.to), 'does not ask the same person again');

  for (let i = 0; i < 20 && agent.pending().length; i += 1) agent.answer(agent.pending()[0].to, true);
  assert.equal(agent.apply(), true);
  assert.notEqual(agent.assignments.c3, 'bilal');
  assert.deepEqual(audit(team, agent.assignments).filter((p) => p.type !== 'uncovered'), []);
});

test('an agreed change survives later replanning', async () => {
  const agent = fresh();
  agent.drop('bilal', ['c1', 'c3']);
  const first = agent.pending()[0];
  agent.answer(first.to, true);
  const second = agent.pending()[0];
  if (second) agent.answer(second.to, false);
  assert.equal(agent.plan.assignments[first.shiftId], first.to);
});

test('when nobody can cover, it says why and what would help', () => {
  const agent = fresh();
  agent.drop('bilal', ['c1']); // Tuesday, when Farah is away
  for (let i = 0; i < 30 && agent.pending().length; i += 1) agent.answer(agent.pending()[0].to, false);
  const { plan } = agent;
  assert.ok(plan.uncovered.length > 0);
  assert.equal(plan.gaps.length, plan.uncovered.length);
  assert.equal(plan.gaps[0].reasons.length, team.people.length);
  assert.ok(plan.favours.length > 0);
});

test('a failing model falls back to the parser and says so', async () => {
  const agent = fresh({ interpret: async () => { throw new Error('quota'); } });
  const out = await agent.receive("Bilal can't do Tuesday", 'asha');
  assert.equal(out.type, 'plan');
  assert.ok(agent.trace.some((t) => t.step === 'model unavailable'));
});

test('a model cannot name a person or shift that is not on the rota', async () => {
  const agent = fresh({ interpret: async () => ({ type: 'absence', personName: 'Zed', days: [99] }) });
  assert.equal((await agent.receive('hi', 'asha')).type, 'question');
});

test('a swap asks both people and does not ask anyone to hand over a shift they dropped', () => {
  const agent = fresh();
  agent.drop('bilal', ['c1']);
  const [toBilal, toAsha] = agent.plan.messages;
  assert.equal(agent.plan.messages.length, 2);
  assert.doesNotMatch(toBilal.text, /hand over/);
  assert.match(toAsha.text, /hand over Mon/);
});

test('agreeing to a swap still respects shift limits (regression)', () => {
  const agent = fresh();
  agent.drop('bilal', ['c1']);
  agent.answer(agent.plan.messages[0].to, false);
  agent.answer(agent.plan.messages[0].to, false);
  while (agent.pending().length) agent.answer(agent.pending()[0].to, true);
  assert.deepEqual(agent.plan.problems, []);
  assert.equal(agent.canApply(), true);
});

test('no plan breaks a rule through 500 random conversations', () => {
  let x = 12345;
  const r = (n) => { x = (x * 48271) % 2147483647; return x % n; };
  for (let run = 0; run < 500; run += 1) {
    const agent = fresh();
    for (let step = 0; step < 14; step += 1) {
      const waiting = agent.pending();
      const roll = r(10);
      if (roll < 2 || !waiting.length) {
        const held = Object.entries(agent.assignments);
        const [sid, pid] = held[r(held.length)];
        agent.drop(pid, [sid]);
      } else {
        agent.answer(waiting[r(waiting.length)].to, roll < 7);
      }
      assert.deepEqual(agent.plan.problems, [], `run ${run} step ${step}`);
      if (agent.canApply() && r(4) === 0) agent.apply();
    }
  }
});
