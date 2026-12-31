import { readFileSync } from 'node:fs';
import { getConversationContext } from '../lib/prompt-context';
import assert from 'node:assert/strict';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';
const config = getScenarioConfig();
assert.equal(config.id, "08-recruitment-screening");
assert.equal(getScenarioPresentation().id, config.id);
const { runCommand, assistantPrompt } = getScenarioPresentation().developer;
assert.equal(runCommand.split('\n').at(-1), 'pnpm run dev');
assert.match(assistantPrompt, /pnpm run dev.*local URL printed in the terminal/);
const pinnedAddress = /--port\b|localhost:\d+|\bPORT=\d+/;
assert.doesNotMatch(runCommand + assistantPrompt, pinnedAddress);
for (const name of ['README.md', 'README.zh-CN.md', 'README.ja.md', 'RECIPE.md']) {
  const doc = readFileSync(name, 'utf8');
  assert.match(doc, /^pnpm run dev$/m);
  assert.doesNotMatch(doc, pinnedAddress, name);
  assert.match(doc, /local URL printed in the terminal|终端显示的本地地址|ターミナルに表示されたローカル URL/, name);
}
for (const key of ['role', 'workflow', 'guardrails', 'greeting'] as const) assert.ok(config[key]);
assert.match(getScenarioPrompt(), /# Goal and conversation flow/);
assert.match(getScenarioPrompt(), /Practice only/);
assert.match(getScenarioPrompt(), /Never score/);
assert.doesNotMatch(getScenarioPrompt(), /AG-100[123]|patient-alex|AST-R3001|travelerKey|participantId/);
assert.match(getScenarioPrompt(true), /present_interview_summary/);
assert.doesNotMatch(getScenarioPrompt(), /present_interview_summary/);
assert.match(getScenarioPrompt(), /one question at a time/);
assert.match(getScenarioPrompt(), /skip stays unanswered/);
for (const tools of [false, true]) {
  const prompt = getScenarioPrompt(tools);
  assert.match(prompt, /complete interviewer question immediately before an explicit skip request/);
  assert.match(prompt, /Never substitute a later question/);
  assert.match(prompt, /only whole candidate questions that were actually asked and still lack an answer/);
  assert.match(prompt, /no outstanding candidate questions/);
}
console.log('Scenario conversation contract passed: ' + config.id);

// Calendar regressions: U.S. dates can differ from UTC and offsets change with DST.
const localNight = getConversationContext('America/New_York', new Date('2026-11-05T02:30:00Z'));
assert.match(localNight, /Current local date: 2026-11-04/);
assert.match(localNight, /UTC-05:00/);
assert.match(getConversationContext('America/New_York', new Date('2026-03-08T06:30:00Z')), /UTC-05:00/);
assert.match(getConversationContext('America/New_York', new Date('2026-03-08T07:30:00Z')), /UTC-04:00/);
assert.match(getConversationContext('America/Chicago', new Date('2026-07-01T03:30:00Z')), /Current local date: 2026-06-30/);
assert.match(getConversationContext('America/New_York', new Date('2026-12-31T17:00:00Z')), /2027-01-01 Friday/);
assert.match(getConversationContext('America/New_York', new Date('2028-02-28T17:00:00Z')), /2028-02-29 Tuesday; 2028-03-01 Wednesday/);
console.log('Prompt local-date, DST and calendar regressions passed.');
