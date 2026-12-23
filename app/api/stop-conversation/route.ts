import { beginStop } from '@/lib/interview/session';
import { z } from 'zod';
import { verify, readJson, reply } from '@/lib/interview/security';
import { NextResponse } from 'next/server';
import { AgoraClient, V3Error } from 'agora-agents';
import { ConvoAITokenBuilder } from 'agora-token';
import { TOKEN_LIFETIME_SECONDS } from '@/lib/agora';
import { StopConversationRequest } from '@/types/conversation';

function isSessionAlreadyStoppingOrStopped(error: unknown): boolean {
  if (!(error instanceof V3Error)) return false;
  // 404 TaskNotFound: the session is gone. Any other 404 (for example an unknown project) is a real failure.
  if (error.statusCode === 404) return !error.reason || error.reason === 'TaskNotFound';
  // 409 TaskNotRunning / TaskConflict: the session already stopped or is stopping.
  return (
    error.statusCode === 409 &&
    (error.reason === 'TaskNotRunning' || error.reason === 'TaskConflict')
  );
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
    const client = new AgoraClient({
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
      // agent_id carries the v3 session ID returned by /api/invite-agent.
      await client.sessions.stop({ agentSessionId: agent_id });
    } catch (error) {
      if (isSessionAlreadyStoppingOrStopped(error)) {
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
