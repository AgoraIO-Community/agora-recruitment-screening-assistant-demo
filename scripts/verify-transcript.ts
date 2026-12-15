import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ConversationPanel,
  type ConversationPanelProps,
} from '../components/agent-ui/conversation-panel';
import assert from 'node:assert/strict';
import { getScenarioPresentation } from '../lib/presentation';

function verifyTranscript() {
  const render = (
    messages: ConversationPanelProps['messages'],
    voiceState: ConversationPanelProps['voiceState'],
  ) =>
    renderToStaticMarkup(
      createElement(ConversationPanel, {
        id: 'transcript-test',
        name: getScenarioPresentation().name,
        messages,
        voiceState,
        pending: false,
      }),
    );
  for (const state of ['connecting', 'ready', 'ended'] as const) {
    assert.doesNotMatch(
      render([], state),
      /data-slot="message"/,
      `Empty ${state} transcript rendered a speaker message`,
    );
  }
  const messages: ConversationPanelProps['messages'] = [
    { id: '1', role: 'agent', text: 'What did you change?' },
    { id: '2', role: 'user', text: 'I improved onboarding.' },
  ];
  const transcript = render(messages, 'listening');
  assert.equal(transcript.split('data-slot="message"').length - 1, messages.length);
  for (const message of messages) assert.ok(transcript.includes(message.text));
}

verifyTranscript();
