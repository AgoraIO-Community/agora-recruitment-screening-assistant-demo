import assert from 'node:assert/strict';
import {
  agentExit, clientDeadline, clockPhase, cues, diagnosticCode, secondsLeft, StopGate,
} from '../lib/interview/timing';
import { answers } from '../lib/interview/notes';
import { getScenarioPrompt } from '../lib/agent-config';

const deadline = 600000;
const timing = { deadlineAt: deadline, serverNow: 4800 };
assert.equal(clientDeadline(timing, -200, 5100), deadline);
assert.equal(clientDeadline({ ...timing, serverNow: NaN }, 0, 5100), deadline);
assert.equal(clientDeadline(timing, -200000, -195000), 400200);
assert.equal(secondsLeft(clientDeadline({ ...timing, serverNow: 600001 }, 0, 605000), 605000), 0);
for (const [elapsed, seconds, phase] of [
  [539000, 61, 'draft'], [540000, 60, 'minute'], [569000, 31, 'minute'],
  [570000, 30, 'closing'], [599000, 1, 'closing'], [599999, 1, 'closing'],
  [600000, 0, 'expired'], [601000, 0, 'expired'],
] as const) {
  assert.equal(secondsLeft(deadline, elapsed), seconds);
  assert.equal(clockPhase(seconds), phase);
}
for (const enabled of [true, false]) assert.match(getScenarioPrompt(enabled), /final 30 seconds ask no more questions/);
assert.equal(agentExit('idle'), undefined);
assert.equal(agentExit('error', ''), undefined);
assert.equal(agentExit('failed', 'agent_error'), 'agent_error');
assert.equal(agentExit('idle', 'IDLE_TIMEOUT'), 'idle');
assert.equal(agentExit('error', 'TOKEN_EXPIRED'), 'transport');
assert.equal(diagnosticCode('provider detail and confidential text'), 'unknown');
assert.equal(diagnosticCode(401), '401');
const manual = new StopGate();
assert.equal(manual.begin('manual', 599999, false), 'manual');
assert.equal(manual.begin('deadline', 600000, true), undefined);
manual.finish(true, 601000);
assert.equal(manual.begin('manual', 601001, false), undefined);
const gate = new StopGate();
assert.equal(gate.automatic(598959, deadline), undefined);
assert.equal(gate.automatic(601000, deadline), 'deadline');
assert.equal(gate.begin('deadline', 601000, false), 'deadline');
assert.equal(gate.begin('manual', 601000, true), undefined);
gate.finish(false, 601010);
assert.equal(gate.begin('deadline', 606009, false), undefined);
assert.equal(gate.begin('deadline', 606010, false), 'deadline');
gate.finish(true, 606020);
assert.equal(gate.begin('deadline', 620000, false), undefined);
const early = new StopGate();
assert.equal(early.begin('transport', 598000, false), 'transport');
early.finish(false, 599000);
assert.equal(early.begin('deadline', 604000, false), 'transport');
const complete = { id: '1', role: 'user' as const, text: 'I organized a workshop.' };
assert.deepEqual(answers([
  complete, { ...complete, id: '2', text: cues.minute },
  { ...complete, id: '3', text: cues.closing },
  { ...complete, id: '4', text: 'An unfinished thought', streaming: true },
]), [complete]);
console.log('PASS interview clock boundaries, delayed start, expiry, trigger races, retry, independent errors and draft evidence.');
