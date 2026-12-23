import { randomInt } from 'node:crypto';
import { cloudReservation } from '@/lib/interview/cloud-session';
import { serverless } from '@/lib/interview/runtime';
import { reserve } from '@/lib/interview/session';
import { NextRequest } from 'next/server';
import { AgoraClient, Agent, DeepgramSTT, MiniMaxTTS, OpenAI } from 'agora-agents';
import { ConvoAITokenBuilder } from 'agora-token';
import { z } from 'zod';
import { board } from '@/lib/interview/jobs';
import { approved } from '@/lib/interview/profile';
import {
  connectionSchema,
  ownerSchema,
  digest,
  selectionSchema,
  readJson,
  reply,
  verify,
} from '@/lib/interview/security';
import { AGENT_UID_MIN, AGENT_UID_LIMIT, TOKEN_LIFETIME_SECONDS } from '@/lib/agora';
import { RUNTIME_PROFILE } from '@/lib/runtime-profile';
import { getScenarioConfig, interviewMessages } from '@/lib/agent-config';
import { getScenarioTools } from '@/lib/agent-tools';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export async function POST(request: NextRequest) {
  let reservation: ReturnType<typeof reserve> | undefined;
  try {
    // --- 1. Parse request ---

    const parsed = z
      .strictObject({
        owner: ownerSchema,
        connection: z.string(),
        approval: z.string(),
        job: selectionSchema,
        consent: z.literal(true),
        channel_name: z.string().min(1),
        requester_id: z.string().min(1),
      })
      .safeParse(await readJson(request).catch(() => null));
    if (!parsed.success)
      return reply({ error: 'Review a role, confirm the profile and consent first.' }, 400);
    const { owner, connection, approval, job, channel_name, requester_id } = parsed.data;
    let profile;
    try {
      const scope = verify(connection, 'connection', connectionSchema);
      if (
        scope.owner !== digest(owner) ||
        scope.channel !== channel_name ||
        scope.uid !== requester_id
      )
        throw Error();
      profile = approved(owner, approval, job, connection);
    } catch {
      return reply({ error: 'Profile expired or invalid. Check your details again.' }, 403);
    }
    const role = await board.role(job.id).catch(() => undefined);
    if (!role || role.stale || role.data.hash !== job.hash)
      return reply(
        {
          error:
            role === null
              ? 'Role closed. Choose another role.'
              : 'Posting changed or unavailable. Refresh and review the role again.',
        },
        409,
      );

    // Validate required env vars on first request so misconfiguration surfaces
    // with a clear error message rather than a silent failure.
    const appId = requireEnv('NEXT_PUBLIC_AGORA_APP_ID');
    const appCertificate = requireEnv('NEXT_AGORA_APP_CERTIFICATE');

    // --- 2. Build and start the agent ---

    // AgoraClient authenticates API calls to the Agora Conversational AI v3 API
    // (https://agents.api.agora.io by default).
    const scenario = getScenarioConfig();
    // Older signed connections may have a browser UID in the new Agent range.
    let agentUid: string;
    do {
      agentUid = String(randomInt(AGENT_UID_MIN, AGENT_UID_LIMIT));
    } while (Number(agentUid) === Number(requester_id));

    try {
      if (serverless()) {
        const scoped = await cloudReservation(channel_name, agentUid);
        if (!scoped)
          return reply({ error: 'This interview already started. Use a fresh connection.' }, 409);
        reservation = scoped;
      } else reservation = reserve(channel_name);
    } catch {
      return reply(
        { error: 'This call has already started or is unavailable. Retry with a new connection.' },
        409,
      );
    }
    const { tools: scenarioTools, deliveryKey } = getScenarioTools(
      channel_name,
      reservation.id,
      agentUid,
    );
    const enabled = scenarioTools.length > 0;
    // The explicit builder avoids the SDK 2.14 / agora-token 2.0.7
    // positional-argument mismatch that otherwise creates a one-second token.
    const token = ConvoAITokenBuilder.buildToken(
      appId,
      appCertificate,
      channel_name,
      agentUid,
      TOKEN_LIFETIME_SECONDS,
      TOKEN_LIFETIME_SECONDS,
    );
    const client = new AgoraClient({
      appId,
      appCertificate,
      authToken: token,
    });

    // Pipeline: Deepgram (reseller) STT → OpenAI (reseller) LLM → MiniMax (reseller) TTS.
    // Omit vendor API keys for supported models — AgentKit infers reseller presets on start (see Agora Console / billing).
    const [system, ...context] = interviewMessages(role.data, profile, enabled);
    const agent = new Agent({
      client,
      // v3: the system message becomes the agent instructions; the untrusted posting and
      // candidate profile stay a separate user context message after them.
      instructions: system.content,
      messages: context,
      greeting: scenario.greeting,
      // VAD controls how the agent detects the start and end of a user's turn.
      turnDetection: {
        speechThreshold: 0.5,
        // interruptDurationMs: ms of speech before interruption triggers
        // prefixPaddingMs: audio captured before speech is detected
        startOfSpeech: { type: 'vad', interruptDurationMs: 160, prefixPaddingMs: 300 },
        // silenceDurationMs: ms of silence before the turn ends
        endOfSpeech: { type: 'vad', silenceDurationMs: 1500 },
      },
      // v3 sessions always deliver transcripts, state, metrics and errors over RTM,
      // and enable tools whenever the LLM defines them.
    })
      .withStt(
        new DeepgramSTT({
          model: RUNTIME_PROFILE.recognition.model,
          language: RUNTIME_PROFILE.recognition.language,
        }),
        // BYOK: uncomment the following block and set NEXT_DEEPGRAM_API_KEY
        // new DeepgramSTT({
        //   apiKey: requireEnv('NEXT_DEEPGRAM_API_KEY'),
        //   model: 'nova-3',
        //   language: 'en',
        // }),
      )
      .withLlm(
        new OpenAI({
          model: RUNTIME_PROFILE.reasoning.model,
          failureMessage: 'Please wait a moment.',
          maxHistory: 50,
          tools: scenarioTools.length > 0 ? scenarioTools : undefined,
          params: {
            max_tokens: 1024,
            temperature: 0.3,
            top_p: 0.9,
          },
        }),
        // BYOK: uncomment the following block and set NEXT_LLM_API_KEY and NEXT_LLM_URL
        // new OpenAI({
        //   apiKey: requireEnv('NEXT_LLM_API_KEY'),
        //   url: requireEnv('NEXT_LLM_URL'),
        //   model: 'gpt-4o-mini',
        //   failureMessage: 'Please wait a moment.',
        //   maxHistory: 15,
        //   maxTokens: 1024,
        //   temperature: 0.3,
        //   topP: 0.9,
        // }),
      )
      .withTts(
        new MiniMaxTTS({
          model: RUNTIME_PROFILE.synthesis.model,
          voiceId: RUNTIME_PROFILE.synthesis.voice,
        }),
        // BYOK — ElevenLabs (set NEXT_ELEVENLABS_API_KEY; optional NEXT_ELEVENLABS_VOICE_ID)
        // new (await import('agora-agents')).ElevenLabsTTS({
        //   key: requireEnv('NEXT_ELEVENLABS_API_KEY'),
        //   modelId: 'eleven_flash_v2_5',
        //   voiceId: process.env.NEXT_ELEVENLABS_VOICE_ID ?? 'pNInz6obpgDQGcFmaJgB',
        //   sampleRate: 24000,
        // }),
      );

    // remoteUids restricts the agent to only process audio from this user
    const session = agent.createSession({
      // Provider-enforced uniqueness also covers simultaneous duplicate invites: v3 rejects a
      // second start on this channel with a different request under the same key (409).
      idempotencyKey: 'screen_' + digest(channel_name).slice(0, 32),
      channel: channel_name,
      token,
      agentUid,
      remoteUids: [requester_id],
      idleTimeout: 30,
      // Hard stop that matches the agent token lifetime (seconds).
      maxDuration: TOKEN_LIFETIME_SECONDS,
      audioScenario: 'chorus', // web client → ultra-low-latency chorus profile
      debug: false, // enable debug to show restful API calls in the console
    });

    // start() returns the v3 session ID, which the stop route needs.
    const agentId = await session.start();

    return reply({
      agent_id: agentId,
      agent_uid: agentUid,
      deliveryKey,
      stop: reservation.activate(agentId),
      create_ts: Math.floor(Date.now() / 1000),
      state: 'RUNNING',
    });
  } catch (error) {
    reservation?.cancel();
    if ((error as { statusCode?: number })?.statusCode === 409)
      return reply({ error: 'This interview already started. Use a fresh connection.' }, 409);
    return reply(
      { error: 'Could not start the interview. Check the Agora configuration and retry.' },
      500,
    );
  }
}
