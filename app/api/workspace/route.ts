import { NextRequest, NextResponse } from 'next/server';
import { SCENARIO_KNOWLEDGE } from '@/lib/scenario-knowledge';
import {
  ScreeningError,
  assertNoProhibitedScreeningFields,
  getCandidateWorkspace,
  recordCandidateConsent,
  saveCandidateResponse,
  submitInterviewPacket,
} from '@/lib/screening-store';
import { randomUUID } from 'node:crypto';
import { getSandboxDb } from '@/lib/sandbox-db';
import { CANDIDATE_COOKIE, signDemoSession, verifyDemoSession } from '@/lib/session-auth';
import type { ConsentDecision, QuestionResponseStatus } from '@/types/screening';

const ACTION_ALLOWED_KEYS: Record<string, ReadonlySet<string>> = {
  record_consent: new Set(['action', 'candidateId', 'jobId', 'decision']),
  save_response: new Set([
    'action',
    'candidateId',
    'jobId',
    'questionId',
    'status',
    'responseText',
    'expectedRevision',
  ]),
  submit_packet: new Set([
    'action',
    'candidateId',
    'draftId',
    'approvedRevision',
    'confirmationId',
  ]),
};

function resolveCandidateActor(
  request: NextRequest,
  fallbackCandidateId?: string,
): { actorCandidateId: string; explicitScope: boolean } {
  const sessionHeader = request.headers.get('x-demo-session') ?? request.cookies.get(CANDIDATE_COOKIE)?.value ?? null;
  if (sessionHeader !== null) {
    const session = verifyDemoSession(sessionHeader);
    if (!session) {
      throw new ScreeningError(
        403,
        'invalid_demo_session',
        'Invalid or expired candidate demo session token.',
      );
    }
    return { actorCandidateId: session.candidateId, explicitScope: true };
  }

  if (request.method === 'GET' && !fallbackCandidateId && !request.headers.has('x-candidate-id')) {
    const candidateId = 'cand-' + randomUUID();
    getSandboxDb().prepare(`INSERT INTO candidates
      (candidate_id, display_label, job_id, is_synthetic, consent_status, updated_at)
      VALUES (?, 'Sandbox applicant', ?, 1, 'pending', ?)`).run(candidateId, SCENARIO_KNOWLEDGE.jobId, new Date().toISOString());
    return { actorCandidateId: candidateId, explicitScope: true };
  }
  throw new ScreeningError(403, 'candidate_session_required', 'Open your assigned screening workspace first.');
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const includeRecruiterQueue =
      searchParams.get('includeRecruiterQueue') === 'true' ||
      searchParams.get('queue') === 'true' ||
      searchParams.get('view') === 'recruiter';

    if (includeRecruiterQueue) {
      throw new ScreeningError(
        403,
        'recruiter_role_required',
        'Candidates cannot access the human recruiter review queue.',
      );
    }

    const requestedCandidateId = searchParams.get('candidateId')?.trim() || undefined;
    const requestedPacketId = searchParams.get('packetId')?.trim() || undefined;
    const channelName = searchParams.get('channel')?.trim() || 'workspace';

    const { actorCandidateId } = resolveCandidateActor(request, requestedCandidateId);

    const workspace = getCandidateWorkspace({
      candidateId: actorCandidateId,
      requestedCandidateId,
      requestedPacketId,
      includeRecruiterQueue: false,
    });

    const demoSessionToken = signDemoSession({
      role: 'candidate',
      candidateId: actorCandidateId,
      requesterId: actorCandidateId,
      channelName,
    });

    const response = NextResponse.json({ ...workspace, demoSessionToken });
    response.cookies.set(CANDIDATE_COOKIE, demoSessionToken, {
      httpOnly: true, path: '/', secure: request.nextUrl.protocol === 'https:', sameSite: 'strict',
    });
    return response;
  } catch (error) {
    if (error instanceof ScreeningError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error('GET /api/workspace error:');
    return NextResponse.json(
      {
        error: 'workspace_error',
        message: 'Failed to load workspace.',
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_json', message: 'Request body must be valid JSON.' },
        { status: 400 },
      );
    }

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return NextResponse.json(
        { error: 'invalid_payload', message: 'Request body must be a JSON object.' },
        { status: 400 },
      );
    }

    const body = rawBody as Record<string, unknown>;
    assertNoProhibitedScreeningFields(body);

    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const allowedKeys = ACTION_ALLOWED_KEYS[action];
    if (!allowedKeys) {
      return NextResponse.json(
        {
          error: 'invalid_action',
          message:
            'action must be "record_consent", "save_response", or "submit_packet".',
        },
        { status: 400 },
      );
    }
    assertNoProhibitedScreeningFields(body, allowedKeys);

    const bodyCandidateId =
      typeof body.candidateId === 'string' ? body.candidateId.trim() : undefined;
    const { actorCandidateId, explicitScope } = resolveCandidateActor(
      request,
      bodyCandidateId,
    );

    if (explicitScope && bodyCandidateId && bodyCandidateId !== actorCandidateId) {
      throw new ScreeningError(
        403,
        'forbidden_candidate_scope',
        'Cannot mutate another candidate’s screening workspace.',
      );
    }

    let result: object;

    if (action === 'record_consent') {
      result = recordCandidateConsent({
        candidateId: actorCandidateId,
        jobId:
          typeof body.jobId === 'string' && body.jobId.trim().length > 0
            ? body.jobId.trim()
            : SCENARIO_KNOWLEDGE.jobId,
        decision: body.decision as ConsentDecision,
      });
    } else if (action === 'save_response') {
      result = saveCandidateResponse({
        candidateId: actorCandidateId,
        jobId:
          typeof body.jobId === 'string' && body.jobId.trim().length > 0
            ? body.jobId.trim()
            : SCENARIO_KNOWLEDGE.jobId,
        questionId: typeof body.questionId === 'string' ? body.questionId : '',
        status: body.status as QuestionResponseStatus,
        responseText: typeof body.responseText === 'string' ? body.responseText : '',
        ...(body.expectedRevision !== undefined
          ? { expectedRevision: Number(body.expectedRevision) }
          : {}),
      });
    } else {
      result = submitInterviewPacket({
        candidateId: actorCandidateId,
        draftId: typeof body.draftId === 'string' ? body.draftId : '',
        approvedRevision: Number(body.approvedRevision),
        confirmationId:
          typeof body.confirmationId === 'string' ? body.confirmationId : '',
      });
    }

    const workspace = getCandidateWorkspace({ candidateId: actorCandidateId });
    const demoSessionToken = signDemoSession({
      role: 'candidate',
      candidateId: actorCandidateId,
      requesterId: actorCandidateId,
      channelName: 'workspace',
    });

    return NextResponse.json({
      ...result,
      workspace: {
        ...workspace,
        demoSessionToken,
      },
      demoSessionToken,
    });
  } catch (error) {
    if (error instanceof ScreeningError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error('POST /api/workspace error:');
    return NextResponse.json(
      {
        error: 'workspace_mutation_failed',
        message: 'Failed to update workspace.',
      },
      { status: 500 },
    );
  }
}
