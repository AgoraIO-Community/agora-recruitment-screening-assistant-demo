import { NextRequest, NextResponse } from 'next/server';
import { SCENARIO_KNOWLEDGE } from '@/lib/scenario-knowledge';
import {
  ScreeningError,
  assertNoProhibitedScreeningFields,
  getInterviewPlan,
  recordCandidateConsent,
  saveCandidateResponse,
  submitInterviewPacket,
} from '@/lib/screening-store';
import { verifyDemoSession } from '@/lib/session-auth';
import type { ConsentDecision, QuestionResponseStatus } from '@/types/screening';

const TOOL_ALLOWED_KEYS: Record<string, ReadonlySet<string>> = {
  get_interview_plan: new Set([
    'tool_call_id',
    'job_id',
    'jobId',
    'candidate_id',
    'candidateId',
  ]),
  record_candidate_consent: new Set([
    'tool_call_id',
    'job_id',
    'jobId',
    'decision',
    'candidate_id',
    'candidateId',
  ]),
  save_candidate_response: new Set([
    'tool_call_id',
    'job_id',
    'jobId',
    'question_id',
    'questionId',
    'status',
    'response_text',
    'responseText',
    'expected_revision',
    'expectedRevision',
    'candidate_id',
    'candidateId',
  ]),
  submit_interview_packet: new Set([
    'tool_call_id',
    'draft_id',
    'draftId',
    'approved_revision',
    'approvedRevision',
    'confirmation_id',
    'confirmationId',
    'candidate_id',
    'candidateId',
  ]),
};

function parsePositiveInt(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return Number.NaN;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ tool: string }> },
) {
  try {
    const { tool } = await context.params;
    const session = verifyDemoSession(request.headers.get('x-demo-session'));
    if (!session) {
      return NextResponse.json(
        {
          error: 'unauthorized_tool_session',
          message: 'A valid signed X-Demo-Session header is required.',
        },
        { status: 401 },
      );
    }

    const allowedKeys = TOOL_ALLOWED_KEYS[tool];
    if (!allowedKeys) {
      return NextResponse.json(
        { error: 'unknown_tool', message: `Unknown tool "${tool}".` },
        { status: 404 },
      );
    }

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
    assertNoProhibitedScreeningFields(body, allowedKeys);

    const claimedCandidateId = body.candidate_id ?? body.candidateId;
    if (
      claimedCandidateId !== undefined &&
      claimedCandidateId !== session.candidateId
    ) {
      return NextResponse.json(
        {
          error: 'forbidden_candidate_scope',
          message: 'Tool call candidate identity does not match the signed session.',
        },
        { status: 403 },
      );
    }

    const toolCallId =
      typeof body.tool_call_id === 'string' ? body.tool_call_id : undefined;

    if (tool === 'get_interview_plan') {
      const jobId =
        typeof (body.job_id ?? body.jobId) === 'string'
          ? String(body.job_id ?? body.jobId)
          : SCENARIO_KNOWLEDGE.jobId;
      const result = getInterviewPlan({ jobId });
      return NextResponse.json({
        ...(toolCallId ? { tool_call_id: toolCallId } : {}),
        ...result,
      });
    }

    if (tool === 'record_candidate_consent') {
      const jobId =
        typeof (body.job_id ?? body.jobId) === 'string'
          ? String(body.job_id ?? body.jobId)
          : SCENARIO_KNOWLEDGE.jobId;
      const result = recordCandidateConsent({
        candidateId: session.candidateId,
        jobId,
        decision: body.decision as ConsentDecision,
      });
      return NextResponse.json({
        ...(toolCallId ? { tool_call_id: toolCallId } : {}),
        ...result,
      });
    }

    if (tool === 'save_candidate_response') {
      const jobId =
        typeof (body.job_id ?? body.jobId) === 'string'
          ? String(body.job_id ?? body.jobId)
          : SCENARIO_KNOWLEDGE.jobId;
      const questionId = String(body.question_id ?? body.questionId ?? '');
      const status = body.status as QuestionResponseStatus;
      const responseText = String(body.response_text ?? body.responseText ?? '');
      const rawExpected = body.expected_revision ?? body.expectedRevision;
      const expectedRevision =
        rawExpected !== undefined ? parsePositiveInt(rawExpected) : undefined;

      const result = saveCandidateResponse({
        candidateId: session.candidateId,
        jobId,
        questionId,
        status,
        responseText,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      });
      return NextResponse.json({
        ...(toolCallId ? { tool_call_id: toolCallId } : {}),
        ...result,
      });
    }

    if (tool === 'submit_interview_packet') {
      const draftId = String(body.draft_id ?? body.draftId ?? '');
      const approvedRevision = parsePositiveInt(
        body.approved_revision ?? body.approvedRevision,
      );
      const confirmationId = String(
        body.confirmation_id ?? body.confirmationId ?? '',
      );

      const result = submitInterviewPacket({
        candidateId: session.candidateId,
        draftId,
        approvedRevision,
        confirmationId,
      });
      return NextResponse.json({
        ...(toolCallId ? { tool_call_id: toolCallId } : {}),
        ...result,
      });
    }

    return NextResponse.json(
      { error: 'unknown_tool', message: `Unknown tool "${tool}".` },
      { status: 404 },
    );
  } catch (error) {
    if (error instanceof ScreeningError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { status: error.status },
      );
    }
    console.error('Tool route error:');
    return NextResponse.json(
      {
        error: 'tool_execution_failed',
        message: 'Tool call failed.',
      },
      { status: 500 },
    );
  }
}
