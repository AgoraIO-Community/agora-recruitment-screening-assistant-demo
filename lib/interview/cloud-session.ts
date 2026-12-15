import { AgoraClient, Area } from 'agora-agents';
import { ConvoAITokenBuilder } from 'agora-token';
import { TOKEN_LIFETIME_SECONDS } from '../agora';
import { digest, sign } from './security';
import { randomUUID } from 'node:crypto';

// One fresh server-issued channel per interview. The provider supplies the
// authoritative lifecycle across cold starts. Never request candidate history.
async function channelAgents(channel: string, agentUid: string) {
  const appId = process.env.NEXT_PUBLIC_AGORA_APP_ID;
  const appCertificate = process.env.NEXT_AGORA_APP_CERTIFICATE;
  if (!appId || !appCertificate) throw Error('Missing Agora configuration');
  const client = new AgoraClient({
    area: Area.US,
    appId,
    appCertificate,
    authToken: ConvoAITokenBuilder.buildToken(
      appId,
      appCertificate,
      channel,
      agentUid,
      TOKEN_LIFETIME_SECONDS,
      TOKEN_LIFETIME_SECONDS,
    ),
    timeoutInSeconds: 2,
    maxRetries: 0,
    fetch: (url, options) => fetch(url, { ...options, cache: 'no-store', redirect: 'error' }),
  });
  const page = await client.agents.list(
    {
      appid: appId,
      channel,
      state: '0,1,2,3,4,6',
      limit: 2,
    },
    { abortSignal: AbortSignal.timeout(2200) },
  );
  const { list, count } = page.response.data;
  if (!Array.isArray(list) || list.length > 1 || (count !== undefined && list.length !== count))
    throw Error('Ambiguous channel');
  return list;
}

export async function cloudReservation(channel: string, agentUid: string) {
  const existing = await channelAgents(channel, agentUid);
  if (existing.length) return null;
  const id = randomUUID();
  return {
    id,
    activate(agent: string) {
      if (!agent) throw Error();
      return sign('stop', { agent_id: agent, id }, 3600000);
    },
    cancel() {
      /* No local state to release. */
    },
  };
}

export async function cloudDelivery(
  session: string,
  channel: string,
  agentUid: string,
  operation: string,
) {
  const at = Date.now();
  const [agent] = await channelAgents(channel, agentUid);
  if (agent?.status !== 'RUNNING' || !agent.agent_id) return null;
  return {
    envelope: { agent: agent.agent_id, operation: digest(session + ':' + operation), at },
    signal: AbortSignal.timeout(4500),
    finish() {
      /* The browser deduplicates retries across independent instances. */
    },
  };
}
