import assert from 'node:assert/strict';
import { getConversationContext } from '../lib/prompt-context';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';

const config = getScenarioConfig();
assert.equal(config.id, '08-recruitment-screening');
assert.equal(getScenarioPresentation().id, config.id);
for (const key of ['role', 'workflow', 'guardrails', 'greeting'] as const) {
  assert.ok(config[key]);
}

const fallbackPrompt = getScenarioPrompt();
assert.match(fallbackPrompt, /# Goal and conversation flow/);
assert.match(fallbackPrompt, /# Safety and anti-bias rules/);
assert.match(fallbackPrompt, /# First-version boundary/);
assert.match(fallbackPrompt, /No business data lookup/);
assert.match(fallbackPrompt, /zero automated scoring|Strictly prohibit automated suitability scores/i);
assert.doesNotMatch(
  fallbackPrompt,
  /AG-100[123]|patient-alex|AST-R3001|travelerKey|participantId/,
);

const toolPrompt = getScenarioPrompt(config.id, { toolsEnabled: true });
assert.match(toolPrompt, /# Sandbox tool boundary/);
assert.match(toolPrompt, /record_candidate_consent/);
assert.match(toolPrompt, /save_candidate_response/);
assert.match(toolPrompt, /submit_interview_packet/);
assert.doesNotMatch(
  toolPrompt,
  /AG-100[123]|patient-alex|AST-R3001|travelerKey|participantId/,
);

console.log('Scenario conversation contract passed: ' + config.id);

// Calendar regressions: U.S. dates can differ from UTC and offsets change with DST.
const localNight = getConversationContext(
  'America/New_York',
  new Date('2026-11-05T02:30:00Z'),
);
assert.match(localNight, /Current local date: 2026-11-04/);
assert.match(localNight, /UTC-05:00/);
assert.match(
  getConversationContext('America/New_York', new Date('2026-03-08T06:30:00Z')),
  /UTC-05:00/,
);
assert.match(
  getConversationContext('America/New_York', new Date('2026-03-08T07:30:00Z')),
  /UTC-04:00/,
);
assert.match(
  getConversationContext('America/Chicago', new Date('2026-07-01T03:30:00Z')),
  /Current local date: 2026-06-30/,
);
assert.match(
  getConversationContext('America/New_York', new Date('2026-12-31T17:00:00Z')),
  /2027-01-01 Friday/,
);
assert.match(
  getConversationContext('America/New_York', new Date('2028-02-28T17:00:00Z')),
  /2028-02-29 Tuesday; 2028-03-01 Wednesday/,
);
console.log('Prompt local-date, DST and calendar regressions passed.');
