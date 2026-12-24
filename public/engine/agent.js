// The agent loop: read a message, plan a repair, audit it, ask the people it
// affects, and replan around their answers. Nothing changes the rota until the
// coordinator applies an audited plan.

import { audit } from './audit.js';
import { parse, resolve } from './intake.js';
import { label } from './rules.js';
import { explain, solve, unlocks } from './solver.js';

export class Agent {
  constructor(team, assignments, { interpret, today = 0 } = {}) {
    this.team = team;
    this.assignments = { ...assignments };
    this.interpret = interpret;
    this.today = today;
    this.trace = [];
    this.reset();
  }

  reset() {
    this.absent = new Set();
    this.declined = new Set();
    this.confirmed = {};
    this.released = new Set();
    this.plan = null;
  }

  log(step, detail) { this.trace.push({ step, detail }); }

  name(id) { return this.team.people.find((p) => p.id === id)?.name ?? id; }

  shift(id) { return this.team.shifts.find((s) => s.id === id); }

  /** People who have been asked and have not answered. */
  pending() {
    if (!this.plan) return [];
    return this.plan.changes.filter((c) => c.to && this.confirmed[c.shiftId] !== c.to);
  }

  async receive(message, senderId) {
    const context = { team: this.team, senderId, today: this.today, pendingFor: this.pending().map((c) => c.to) };
    let query = null;
    let reader = 'built-in parser';
    if (this.interpret) {
      try {
        query = await this.interpret(message, context);
        reader = 'language model';
      } catch (error) {
        this.log('model unavailable', `${error.message}. Using the built-in parser.`);
      }
    }
    query ??= parse(message, context);
    const found = resolve(query, { team: this.team, assignments: this.assignments, senderId });
    this.log('read message', `"${message}" read by the ${reader}`);

    if (found.type === 'question') { this.log('asked', found.text); return found; }
    if (found.type === 'reply') {
      return this.answer(senderId, found.answer === 'yes');
    }
    return this.drop(found.personId, found.shiftIds);
  }

  /** A person cannot work these shifts. */
  drop(personId, shiftIds) {
    for (const sid of shiftIds) {
      this.absent.add(`${personId}|${sid}`);
      if (this.confirmed[sid] === personId) {
        delete this.confirmed[sid];
        // Their swap is off, so what they offered to hand over is theirs again.
        for (const key of this.released) if (key.startsWith(`${personId}|`)) this.released.delete(key);
      }
      this.log('absence', `${this.name(personId)} cannot work ${label(this.shift(sid))}`);
    }
    return this.replan();
  }

  /**
   * A person says yes or no to everything they were asked, as one bundle: the
   * shifts they would take and the ones they would hand over.
   */
  answer(personId, yes) {
    const asks = this.pending().filter((c) => c.to === personId);
    if (!asks.length) return { type: 'question', text: 'There is nothing waiting for that answer.' };
    const what = asks.map((c) => label(this.shift(c.shiftId))).join(' and ');
    if (yes) {
      for (const c of asks) this.confirmed[c.shiftId] = personId;
      for (const c of this.plan.changes) if (c.from === personId) this.released.add(`${personId}|${c.shiftId}`);
      this.log('confirmed', `${this.name(personId)} takes ${what}`);
    } else {
      for (const c of asks) this.declined.add(`${personId}|${c.shiftId}`);
      this.log('declined', `${this.name(personId)} said no to ${what}. Planning around it.`);
    }
    return this.replan();
  }

  replan() {
    const options = { absent: this.absent, declined: this.declined, released: this.released, locked: this.confirmed };
    const result = solve(this.team, this.assignments, options);
    this.log('planned', `${result.changes.filter((c) => c.to).length} change(s), ${result.uncovered.length} uncovered, ${result.nodes} options searched${result.complete ? '' : ' (search limit hit: may not be the smallest repair)'}`);
    const problems = audit(this.team, result.assignments, { absent: this.absent, declined: this.declined, released: this.released });
    const unexpected = problems.filter((p) => !(p.type === 'uncovered' && result.uncovered.includes(p.shiftId)));
    this.log('audited', unexpected.length ? `${unexpected.length} rule(s) broken: ${unexpected.map((p) => p.text).join('; ')}` : 'every filled shift passes every rule');
    const gaps = result.uncovered.map((sid) => ({ shiftId: sid, reasons: explain(this.team, result.assignments, sid, options) }));
    const favours = result.uncovered.length ? unlocks(this.team, this.assignments, options) : [];
    for (const gap of gaps) this.log('no cover', label(this.shift(gap.shiftId)));
    this.plan = { ...result, problems: unexpected, gaps, favours };
    this.plan.messages = this.drafts(this.plan);
    return { type: 'plan', plan: this.plan };
  }

  /** One message per person for the coordinator to send. The agent never sends them itself. */
  drafts(plan) {
    const asks = new Map();
    for (const c of plan.changes) {
      if (!c.to || this.confirmed[c.shiftId] === c.to) continue;
      if (!asks.has(c.to)) asks.set(c.to, []);
      asks.get(c.to).push(c.shiftId);
    }
    return [...asks].map(([to, shiftIds]) => {
      const take = shiftIds.map((id) => label(this.shift(id))).join(' and ');
      const gives = plan.changes
        .filter((x) => x.from === to && !this.absent.has(`${to}|${x.shiftId}`) && !this.released.has(`${to}|${x.shiftId}`))
        .map((x) => label(this.shift(x.shiftId)));
      return { to, shiftIds, text: `Hi ${this.name(to)}, can you take ${take}?${gives.length ? ` You would hand over ${gives.join(' and ')}.` : ''} Reply yes or no.` };
    });
  }

  canApply() {
    return Boolean(this.plan) && this.pending().length === 0 && this.plan.problems.length === 0;
  }

  /** The coordinator accepts the plan. Uncovered shifts stay visibly empty. */
  apply() {
    if (!this.canApply()) return false;
    this.assignments = { ...this.plan.assignments };
    for (const sid of this.plan.uncovered) delete this.assignments[sid];
    this.log('applied', `rota updated, ${this.plan.uncovered.length} shift(s) still open`);
    // Absences and refusals stay on record for later repairs.
    this.confirmed = {};
    this.released = new Set();
    this.plan = null;
    return true;
  }
}
