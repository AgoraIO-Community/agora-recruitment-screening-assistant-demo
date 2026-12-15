import { beginStop } from '@/lib/interview/session';
import { z } from 'zod';
import { verify, readJson, reply } from '@/lib/interview/security';
import { NextResponse } from 'next/server';
import { AgoraClient, Area } from 'agora-agents';
import { ConvoAITokenBuilder } from 'agora-token';
import { TOKEN_LIFETIME_SECONDS } from '@/lib/agora';
import { StopConversationRequest } from '@/types/conversation';

function isAgentAlreadyStoppingOrStopped(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const maybeErr = error as {
    statusCode?: number;
    body?: { detail?: string; reason?: string };
    message?: string;
  };

  const statusCode = maybeErr.statusCode;
  const reason = maybeErr.body?.reason?.toLowerCase();
  const detail = maybeErr.body?.detail?.toLowerCase() ?? maybeErr.message?.toLowerCase() ?? '';

  if (statusCode === 404) return true;
  if (reason === 'invalidrequest' && detail.includes('already in the process of shutting down')) {
    return true;
  }
  return false;
}

export async function POST(request: Request) {
  let finish: ReturnType<typeof beginStop> | undefined;
  try {
    const body: StopConversationRequest = (await readJson(request)) as StopConversationRequest;
    const { agent_id } = body;

    if (!agent_id) {
      return NextResponse.json({ error: 'agent_id is required' }, { status: 400 });
    }

    try {
      const scope = verify(
        body.stop,
        'stop',
        z.strictObject({ agent_id: z.string(), id: z.string().uuid() }),
      );
      if (scope.agent_id !== agent_id) throw Error();
      finish = beginStop(scope.id, agent_id);
      if (!finish) return reply({ success: true, state: 'already-stopped' });
    } catch {
      return reply({ error: 'Invalid stop scope' }, 403);
    }
    const appId = process.env.NEXT_PUBLIC_AGORA_APP_ID;
    const appCertificate = process.env.NEXT_AGORA_APP_CERTIFICATE;
    if (!appId || !appCertificate) {
      throw new Error(
        'Missing Agora configuration. Set NEXT_PUBLIC_AGORA_APP_ID and NEXT_AGORA_APP_CERTIFICATE.',
      );
    }

    // area: change to Area.EU or Area.AP for European or Asia-Pacific deployments.
    const client = new AgoraClient({
      area: Area.US,
      appId,
      appCertificate,
      authToken: ConvoAITokenBuilder.buildToken(
        appId,
        appCertificate,
        'stop',
        '0',
        TOKEN_LIFETIME_SECONDS,
        TOKEN_LIFETIME_SECONDS,
      ),
    });
    try {
      await client.stopAgent(agent_id);
    } catch (error) {
      if (isAgentAlreadyStoppingOrStopped(error)) {
        // Treat stop as idempotent: agent is already exiting (or gone).
        finish(true);
        return NextResponse.json({ success: true, state: 'already-stopping' });
      }
      throw error;
    }

    finish(true);
    return NextResponse.json({ success: true });
  } catch {
    finish?.(false);
    return reply({ error: 'Could not stop the interview' }, 500);
  }
}
