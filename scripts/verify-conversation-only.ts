import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConversationPanel, type ConversationPanelProps } from '../components/agent-ui/conversation-panel';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { signDemoSession } from '../lib/session-auth';
import { Agent } from 'agora-agents';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';

function verifyTranscript() {
  const render = (messages: ConversationPanelProps['messages'], voiceState: ConversationPanelProps['voiceState']) =>
    renderToStaticMarkup(createElement(ConversationPanel, {
      id: 'transcript-test', name: getScenarioPresentation().name, messages, voiceState, pending: false,
    }));
  for (const state of ['connecting', 'ready', 'ended'] as const) {
    assert.doesNotMatch(render([], state), /data-slot="message"/, `Empty ${state} transcript rendered a speaker message`);
  }
  const messages: ConversationPanelProps['messages'] = [
    {id: '1', role: 'agent', text: 'What dates are you considering?'},
    {id: '2', role: 'user', text: 'Friday for two nights.'},
  ];
  const transcript = render(messages, 'listening');
  assert.equal(transcript.split('data-slot="message"').length - 1, messages.length);
  for (const message of messages) assert.ok(transcript.includes(message.text));
}

async function main() {
  verifyTranscript();
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.deepEqual(getScenarioTools({ baseUrl: 'http://localhost:3000' }), []);
  assert.match(getScenarioPrompt(), /Local conversation-only fallback|No business data lookup/);
  assert.match(
    getScenarioPrompt(config.id, { toolsEnabled: true }),
    /Sandbox screening tools are active/,
  );

  const landing = fs.readFileSync('components/LandingPage.tsx', 'utf8');
  assert.doesNotMatch(
    landing,
    /api\/scenarios|shopping_session_id|event_session_id|followUpApi|useShopping|useFollowUps/,
  );

  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalLegacyOrigin = process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
  const originalToolBaseUrl = process.env.SCENARIO_TOOL_BASE_URL;

  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;

  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return {
      start: async () => {
        starts += 1;
        return 'screening-agent-id';
      },
    };
  }) as unknown as typeof Agent.prototype.createSession;

  try {
    // 1. Localhost fallback: tools remain disabled on http://localhost without SCENARIO_TOOL_BASE_URL
    //    even if a legacy TOP_TEN_SCENARIO_TOOL_BASE_URL variable is present.
    delete process.env.SCENARIO_TOOL_BASE_URL;
    for (const legacyOrigin of [undefined, 'https://legacy-tools.example.test']) {
      if (legacyOrigin) process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = legacyOrigin;
      else delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;

      const response = await POST(
        new NextRequest('http://localhost/api/invite-agent', {
          method: 'POST',
          body: JSON.stringify({
            requester_id: 'voice-user',
            channel_name: 'voice-only-channel',
          }),
        }),
      );
      const result = await response.json();
      assert.equal(
        response.status,
        200,
        'Localhost voice conversation must start without HTTPS tools: ' +
          JSON.stringify(result),
      );
      assert.equal(result.agent_id, 'screening-agent-id');
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, false);
      assert.deepEqual(actual.llm?.tools ?? [], []);
      assert.equal(actual.fillerWords, undefined);
      assert.deepEqual((sessionOptions as { remoteUids: string[] }).remoteUids, [
        'voice-user',
      ]);
      assert.equal(
        actual.instructions,
        getScenarioPrompt(config.id, { toolsEnabled: false }),
      );
    }

    // 2. HTTPS tool activation via SCENARIO_TOOL_BASE_URL
    process.env.SCENARIO_TOOL_BASE_URL = 'https://screening-tools.example.test';
    const signedHeaders = { 'x-demo-session': signDemoSession({ role: 'candidate', candidateId: 'cand-synthetic-morgan', requesterId: 'voice-user-2', channelName: 'workspace' }) };
    const envResponse = await POST(
      new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        headers: signedHeaders,
        body: JSON.stringify({
          requester_id: 'voice-user-2',
          channel_name: 'screening-https-env',
          candidate_id: 'cand-synthetic-morgan',
        }),
      }),
    );
    assert.equal(envResponse.status, 200);
    const envAgent = captured as unknown as Agent;
    assert.equal(envAgent.advancedFeatures?.enable_rtm, true);
    assert.equal(envAgent.advancedFeatures?.enable_tools, true);
    assert.equal(envAgent.fillerWords?.enable, true);
    assert.equal(envAgent.fillerWords?.trigger?.mode, 'fixed_time');
    assert.equal(
      envAgent.fillerWords?.trigger?.fixed_time_config?.response_wait_ms,
      1500,
    );
    assert.equal(envAgent.fillerWords?.content?.mode, 'static');
    assert.equal(
      envAgent.instructions,
      getScenarioPrompt(config.id, { toolsEnabled: true }),
    );
    const envTools = envAgent.llm?.tools ?? [];
    assert.deepEqual(
      envTools.map((tool) => tool.function.name),
      [
        'get_interview_plan',
        'record_candidate_consent',
        'save_candidate_response',
        'submit_interview_packet',
      ],
    );
    for (const tool of envTools) {
      assert.ok(
        tool.server.url.startsWith('https://screening-tools.example.test/api/tools/'),
      );
      assert.ok(tool.server.headers?.['X-Demo-Session']);
      for (const value of Object.values(tool.server.headers ?? {})) {
        assert.doesNotMatch(value, /\{\{args\./);
      }
    }

    // 3. Unconfigured HTTPS hosts cannot receive tool credentials
    delete process.env.SCENARIO_TOOL_BASE_URL;
    const httpsResponse = await POST(
      new NextRequest('https://recruitment-origin.example.test/api/invite-agent', {
        method: 'POST',
        headers: signedHeaders,
        body: JSON.stringify({
          requester_id: 'cand-synthetic-avery',
          channel_name: 'screening-https-origin',
        }),
      }),
    );
    assert.equal(httpsResponse.status, 200);
    const originAgent = captured as unknown as Agent;
    assert.equal(originAgent.advancedFeatures?.enable_tools, false);
    assert.deepEqual(originAgent.llm?.tools ?? [], []);
    assert.equal(starts, 4);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalLegacyOrigin === undefined) {
      delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    } else {
      process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = originalLegacyOrigin;
    }
    if (originalToolBaseUrl === undefined) {
      delete process.env.SCENARIO_TOOL_BASE_URL;
    } else {
      process.env.SCENARIO_TOOL_BASE_URL = originalToolBaseUrl;
    }
  }
  console.log(
    'Conversation fallback, HTTPS tool activation, and page isolation passed: ' +
      config.id,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
