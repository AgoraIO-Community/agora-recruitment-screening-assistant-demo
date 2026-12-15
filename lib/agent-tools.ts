import type { LlmTool } from 'agora-agents';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { events, type Tool } from './interview/contracts';
import { sign } from './interview/security';

const descriptions: Record<Tool, string> = {
  show_interview_progress:
    'Display current topic. For skips send the exact original question. On later answers send answeredQuestion and answer as complete turns. Otherwise use empty strings.',
  present_interview_summary:
    'Display unverified factual notes for local correction. Use complete candidate turns for examples and preferences. Empty strings for missing information.',
  stop_interview: 'Request ending the current call only when the candidate directly asks to stop.',
};

// A deployment's immutable URL is assigned by Vercel after the upload.
// Never derive a signed tool destination from incoming request headers.
function toolOrigin() {
  const origin = process.env.INTERVIEW_TOOL_ORIGIN;
  if (origin !== 'vercel-preview') return origin;
  const host = process.env.VERCEL_URL;
  if (
    process.env.VERCEL_ENV !== 'preview' ||
    !host ||
    !/^[a-z0-9][a-z0-9-]*[a-z0-9]\.vercel\.app$/.test(host)
  ) throw Error('Invalid Vercel Preview callback host');
  return 'https://' + host;
}

export function getScenarioTools(channel: string, session: string, agentUid: string) {
  const origin = toolOrigin();
  const tools: LlmTool[] = [];
  if (!origin || !process.env.AGORA_CUSTOMER_ID || !process.env.AGORA_CUSTOMER_SECRET)
    return { tools, deliveryKey: '' };
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) throw Error();
  const deliveryKey = randomBytes(32).toString('base64');
  for (const name of Object.keys(events) as Tool[]) {
    const schema = z.toJSONSchema(events[name], { io: 'input' });
    const properties = schema.properties as Record<string, unknown>;
    const args = Object.keys(properties);
    const capability = sign('tool', { session, channel, agentUid, deliveryKey, name }, 10 * 60_000);
    tools.push({
      type: 'function',
      function: {
        name,
        description: descriptions[name],
        parameters: { type: 'object', properties, required: args, additionalProperties: false },
      },
      execution: { mode: 'sync' },
      server: {
        method: 'POST',
        url: origin + '/api/interview-tool',
        timeout_ms: 8000,
        headers: {
          'X-Tool-Call': '{{tool_call_id}}',
          Authorization: 'Bearer ' + capability,
          'Content-Type': 'application/json',
        },
        body: Object.fromEntries(args.map((key) => [key, '{{args.' + key + '}}'])),
      },
    });
  }
  return { tools, deliveryKey };
}
