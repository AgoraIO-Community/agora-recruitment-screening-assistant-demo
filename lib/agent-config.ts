import type { ScenarioConfig } from '../types/agent-config';
import {
  CONVERSATION_BOUNDARY,
  CONVERSATION_RULES,
  TOOL_SANDBOX_BOUNDARY,
  getConversationContext,
} from './prompt-context';
import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';

export const config: ScenarioConfig = {
  id: '08-recruitment-screening',
  title: 'Recruitment Screening Assistant',
  role: 'support-engineer interview assistant',
  workflow:
    'Run a focused Support Engineer screening conversation using the supplied versioned question bank (' +
    SCENARIO_KNOWLEDGE.version +
    '). Before saving any answers, explain the sandbox consent notice: participation is optional, a human reviewer makes all hiring decisions, and there is zero automated scoring or protected-trait inference. Ask whether the candidate grants consent to record draft answers.\n\nIf the candidate declines or withdraws consent, immediately honor their choice, purge any unsent draft responses if tools are active, and end without retaining answers. Once consent is granted, ask one question at a time across q1 through q6 (incident ownership, API troubleshooting, network diagnosis, prioritization, customer communication, and prevention), using follow-ups when an answer leaves an important evidence gap.\n\nDistinguish what the candidate personally did from what the team did. Ask for the evidence that narrowed the issue, the action they took, and how recovery was verified. Respect skipped questions (save status as skipped without inventing answers) and allow the candidate to revisit or edit earlier answers before submission.\n\nAt recap, read back the exact question version, summarize answered versus skipped topics using only candidate-reported facts, and ask for explicit confirmation of the current draft revision before submitting to the human recruiter queue.',
  guardrails:
    'The Support Engineer role and sandbox screening queue are configured demonstration records, not a live employer ATS. Do not request identity documents, age, family information, health information, secrets, or customer credentials. Strictly prohibit automated suitability scores, ratings, rankings, pass/fail labels, protected-characteristic inference, or automated hiring status changes. A spoken communication example does not certify writing ability or language proficiency. Leave every hiring decision exclusively to a human reviewer.',
  greeting:
    'Hi, I can guide you through a Support Engineer screening conversation, one question at a time. Before we begin, I will share the consent notice and check if you would like to proceed.',
};

export function getScenarioConfig(): ScenarioConfig {
  return config;
}

export function getScenarioPrompt(
  _scenarioId?: string,
  options?: { toolsEnabled?: boolean },
): string {
  const toolsEnabled = options?.toolsEnabled === true;
  return [
    'You are the ' + config.role + '.',
    '# Goal and conversation flow',
    config.workflow,
    '# Conversation quality',
    CONVERSATION_RULES,
    getConversationContext(SCENARIO_KNOWLEDGE.timeZone),
    '# Static public reference material (not live business records)',
    JSON.stringify(SCENARIO_KNOWLEDGE),
    '# Safety and anti-bias rules',
    config.guardrails,
    toolsEnabled ? '# Sandbox tool boundary' : '# First-version boundary',
    toolsEnabled ? TOOL_SANDBOX_BOUNDARY : CONVERSATION_BOUNDARY,
  ].join('\n\n');
}
