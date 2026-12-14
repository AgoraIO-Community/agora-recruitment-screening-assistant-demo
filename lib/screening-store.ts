import crypto from 'node:crypto';
import type {
  CandidateWorkspaceSnapshot,
  ConsentDecision,
  ConsentStatus,
  DraftQuestionEntry,
  InterviewDraftSnapshot,
  InterviewPlan,
  InterviewPlanQuestion,
  PacketAnswerSnapshot,
  PacketReceipt,
  QuestionResponseStatus,
  RecruiterQueuePacket,
  RecruiterQueueResponse,
} from '@/types/screening';
import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';
import {
  CONSENT_NOTICE_TEXT,
  SYNTHETIC_CANDIDATES,
  getSandboxDb,
  withImmediateTransaction,
} from './sandbox-db';
import { verifyRecruiterAccessToken } from './session-auth';

export const SANDBOX_RECORD_LABEL = 'Sandbox — simulated record';
export const SANDBOX_QUEUE_LABEL = 'Sandbox — simulated human-review queue';
export const DEFAULT_CANDIDATE_ID = SYNTHETIC_CANDIDATES[0].candidateId;

const VALID_CANDIDATE_IDS = new Set<string>(
  SYNTHETIC_CANDIDATES.map((candidate) => candidate.candidateId),
);

const VALID_CONSENT_DECISIONS = new Set<ConsentDecision>([
  'granted',
  'declined',
  'withdrawn',
]);

const VALID_RESPONSE_STATUSES = new Set<QuestionResponseStatus>([
  'answered',
  'skipped',
]);

const PLAN_QUESTIONS: InterviewPlanQuestion[] = SCENARIO_KNOWLEDGE.interviewQuestions.map(
  (item, index) => ({
    questionId: `q${index + 1}`,
    order: index + 1,
    topic: item.topic,
    question: item.question,
    followUps: item.followUps,
  }),
);

const VALID_QUESTION_IDS = new Set<string>(PLAN_QUESTIONS.map((q) => q.questionId));

const PROHIBITED_NORMALIZED_KEYS = new Set<string>([
  'score',
  'suitability',
  'suitabilityscore',
  'fitscore',
  'rating',
  'rank',
  'ranking',
  'grade',
  'pass',
  'passfail',
  'passed',
  'rejected',
  'hiringdecision',
  'employmentdecision',
  'decisionoutcome',
  'recommendation',
  'advance',
  'stageadvancement',
  'statuschange',
  'reviewdecision',
  'reviewstatus',
  'age',
  'dob',
  'dateofbirth',
  'gender',
  'sex',
  'race',
  'ethnicity',
  'religion',
  'nationality',
  'nationalorigin',
  'disability',
  'maritalstatus',
  'familystatus',
  'pregnancy',
  'sexualorientation',
  'protectedtraits',
  'protectedcharacteristics',
  'health',
  'medical',
]);

export class ScreeningError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ScreeningError';
    this.status = status;
    this.code = code;
  }
}

export function isKnownCandidateId(value: unknown): value is string {
  return typeof value === 'string' && (VALID_CANDIDATE_IDS.has(value) || /^cand-[a-f0-9-]{36}$/.test(value));
}

function normalizeFieldKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Enforces the anti-bias human-only boundary: rejects any scoring, rating,
 * hiring-decision, or protected-characteristic fields anywhere in an input object.
 */
export function assertNoProhibitedScreeningFields(
  payload: unknown,
  allowedKeys?: ReadonlySet<string>,
): void {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return;
  }

  const record = payload as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    const normalized = normalizeFieldKey(key);
    if (PROHIBITED_NORMALIZED_KEYS.has(normalized)) {
      throw new ScreeningError(
        400,
        'prohibited_screening_field',
        `Field "${key}" is prohibited: automated suitability scoring, protected-trait inference, and automated hiring status changes are disabled.`,
      );
    }
    if (allowedKeys && !allowedKeys.has(key)) {
      throw new ScreeningError(
        400,
        'unexpected_field',
        `Unexpected field "${key}" in screening request.`,
      );
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      assertNoProhibitedScreeningFields(value);
    }
  }
}

interface RequisitionRow {
  job_id: string;
  title: string;
  question_version: string;
  time_zone: string;
  notice_text: string;
  updated_at: string;
}

interface CandidateRow {
  candidate_id: string;
  display_label: string;
  job_id: string;
  is_synthetic: number;
  consent_status: ConsentStatus;
  consent_updated_at: string | null;
  updated_at: string;
}

interface DraftRow {
  draft_id: string;
  candidate_id: string;
  job_id: string;
  question_version: string;
  draft_revision: number;
  last_confirmed_packet_id: string | null;
  created_at: string;
  updated_at: string;
}

interface DraftResponseRow {
  candidate_id: string;
  job_id: string;
  draft_id: string;
  question_id: string;
  status: QuestionResponseStatus;
  response_text: string;
  updated_at: string;
}

interface PacketRow {
  packet_id: string;
  confirmation_id: string;
  candidate_id: string;
  synthetic_candidate_label: string;
  job_id: string;
  question_version: string;
  draft_id: string;
  approved_revision: number;
  answers_json: string;
  review_status: 'pending_human_review';
  submitted_at: string;
}

function formatPacketReceipt(row: PacketRow, idempotentReplay: boolean): PacketReceipt {
  return {
    source: 'sandbox',
    sandboxLabel: SANDBOX_RECORD_LABEL,
    packetId: row.packet_id,
    confirmationId: row.confirmation_id,
    candidateId: row.candidate_id,
    jobId: row.job_id,
    questionVersion: row.question_version,
    draftId: row.draft_id,
    approvedRevision: row.approved_revision,
    reviewStatus: 'pending_human_review',
    answers: JSON.parse(row.answers_json) as PacketAnswerSnapshot[],
    submittedAt: row.submitted_at,
    idempotentReplay,
  };
}

function buildDraftQuestions(responses: DraftResponseRow[]): DraftQuestionEntry[] {
  const byId = new Map(responses.map((row) => [row.question_id, row]));
  return PLAN_QUESTIONS.map((question) => {
    const saved = byId.get(question.questionId);
    return {
      questionId: question.questionId,
      order: question.order,
      topic: question.topic,
      question: question.question,
      followUps: question.followUps,
      status: saved ? saved.status : 'unanswered',
      responseText: saved ? saved.response_text : '',
      updatedAt: saved ? saved.updated_at : null,
    };
  });
}

export function getInterviewPlan(input?: { jobId?: string }): InterviewPlan {
  const jobId = input?.jobId?.trim() || SCENARIO_KNOWLEDGE.jobId;
  const db = getSandboxDb();
  const requisition = db
    .prepare('SELECT * FROM requisitions WHERE job_id = ?')
    .get(jobId) as RequisitionRow | undefined;

  if (!requisition) {
    throw new ScreeningError(404, 'requisition_not_found', `Unknown requisition "${jobId}".`);
  }

  return {
    source: 'sandbox',
    sandboxLabel: SANDBOX_RECORD_LABEL,
    jobId: requisition.job_id,
    title: requisition.title,
    questionVersion: requisition.question_version,
    timeZone: requisition.time_zone,
    requirements: SCENARIO_KNOWLEDGE.requirements,
    evidenceFramework: SCENARIO_KNOWLEDGE.evidenceFramework,
    unknownRoleFacts: SCENARIO_KNOWLEDGE.unknownRoleFacts,
    consentDisclosure: requisition.notice_text || CONSENT_NOTICE_TEXT,
    questions: PLAN_QUESTIONS,
    updatedAt: new Date().toISOString(),
  };
}

export function recordCandidateConsent(input: {
  candidateId: string;
  jobId?: string;
  decision: ConsentDecision;
}): {
  source: 'sandbox';
  sandboxLabel: string;
  candidateId: string;
  jobId: string;
  decision: ConsentDecision;
  consentStatus: ConsentDecision;
  draftId: string | null;
  draftRevision: number | null;
  retainedRecords: number;
  purged: boolean;
  updatedAt: string;
} {
  const candidateId = input.candidateId?.trim();
  const jobId = input.jobId?.trim() || SCENARIO_KNOWLEDGE.jobId;
  const decision = input.decision;

  if (!candidateId) {
    throw new ScreeningError(400, 'candidate_id_required', 'candidateId is required.');
  }
  if (!VALID_CONSENT_DECISIONS.has(decision)) {
    throw new ScreeningError(
      400,
      'invalid_consent_decision',
      'Consent decision must be "granted", "declined", or "withdrawn".',
    );
  }

  return withImmediateTransaction((db) => {
    const requisition = db
      .prepare('SELECT job_id, question_version FROM requisitions WHERE job_id = ?')
      .get(jobId) as { job_id: string; question_version: string } | undefined;
    if (!requisition) {
      throw new ScreeningError(404, 'requisition_not_found', `Unknown requisition "${jobId}".`);
    }

    const candidate = db
      .prepare('SELECT * FROM candidates WHERE candidate_id = ?')
      .get(candidateId) as CandidateRow | undefined;
    if (!candidate) {
      throw new ScreeningError(404, 'candidate_not_found', `Unknown candidate "${candidateId}".`);
    }

    const now = new Date().toISOString();

    if (decision === 'declined' || decision === 'withdrawn') {
      // Immediately purge any unsent draft responses and active draft on decline/withdrawal.
      db.prepare('DELETE FROM draft_responses WHERE candidate_id = ? AND job_id = ?').run(
        candidateId,
        jobId,
      );
      db.prepare('DELETE FROM interview_drafts WHERE candidate_id = ? AND job_id = ?').run(
        candidateId,
        jobId,
      );
      db.prepare(
        'UPDATE candidates SET consent_status = ?, consent_updated_at = ?, updated_at = ? WHERE candidate_id = ?',
      ).run(decision, now, now, candidateId);

      return {
        source: 'sandbox' as const,
        sandboxLabel: SANDBOX_RECORD_LABEL,
        candidateId,
        jobId,
        decision,
        consentStatus: decision,
        draftId: null,
        draftRevision: null,
        retainedRecords: 0,
        purged: true,
        updatedAt: now,
      };
    }

    db.prepare(
      'UPDATE candidates SET consent_status = ?, consent_updated_at = ?, updated_at = ? WHERE candidate_id = ?',
    ).run('granted', now, now, candidateId);

    let draft = db
      .prepare('SELECT * FROM interview_drafts WHERE candidate_id = ? AND job_id = ?')
      .get(candidateId, jobId) as DraftRow | undefined;

    if (!draft) {
      const draftId = `ISD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      db.prepare(
        `INSERT INTO interview_drafts (
          draft_id, candidate_id, job_id, question_version, draft_revision, last_confirmed_packet_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, NULL, ?, ?)`,
      ).run(draftId, candidateId, jobId, requisition.question_version, now, now);

      draft = db
        .prepare('SELECT * FROM interview_drafts WHERE draft_id = ?')
        .get(draftId) as unknown as DraftRow;
    }

    const countRow = db
      .prepare('SELECT COUNT(*) as total FROM draft_responses WHERE draft_id = ?')
      .get(draft.draft_id) as { total: number };

    return {
      source: 'sandbox' as const,
      sandboxLabel: SANDBOX_RECORD_LABEL,
      candidateId,
      jobId,
      decision: 'granted' as const,
      consentStatus: 'granted' as const,
      draftId: draft.draft_id,
      draftRevision: draft.draft_revision,
      retainedRecords: countRow.total,
      purged: false,
      updatedAt: now,
    };
  });
}

export function saveCandidateResponse(
  input: {
    candidateId: string;
    jobId?: string;
    questionId: string;
    status: QuestionResponseStatus;
    responseText: string;
    expectedRevision?: number;
  } & Record<string, unknown>,
): {
  source: 'sandbox';
  sandboxLabel: string;
  candidateId: string;
  jobId: string;
  draftId: string;
  draftRevision: number;
  questionId: string;
  status: QuestionResponseStatus;
  responseText: string;
  clearedPriorConfirmation: boolean;
  updatedAt: string;
} {
  assertNoProhibitedScreeningFields(
    input,
    new Set([
      'candidateId',
      'jobId',
      'questionId',
      'status',
      'responseText',
      'expectedRevision',
    ]),
  );

  const candidateId = input.candidateId?.trim();
  const jobId = input.jobId?.trim() || SCENARIO_KNOWLEDGE.jobId;
  const questionId = input.questionId?.trim();
  const status = input.status;

  if (!candidateId) {
    throw new ScreeningError(400, 'candidate_id_required', 'candidateId is required.');
  }
  if (!questionId || !VALID_QUESTION_IDS.has(questionId)) {
    throw new ScreeningError(
      400,
      'invalid_question_id',
      'questionId must be one of q1, q2, q3, q4, q5, q6.',
    );
  }
  if (!VALID_RESPONSE_STATUSES.has(status)) {
    throw new ScreeningError(
      400,
      'invalid_response_status',
      'status must be "answered" or "skipped".',
    );
  }

  const trimmedText = typeof input.responseText === 'string' ? input.responseText.trim() : '';
  if (status === 'answered' && trimmedText.length === 0) {
    throw new ScreeningError(
      400,
      'response_text_required',
      'Provide a candidate response when saving status "answered", or choose "skipped".',
    );
  }
  const storedText = status === 'skipped' ? '' : trimmedText;

  if (
    input.expectedRevision !== undefined &&
    (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1)
  ) {
    throw new ScreeningError(
      400,
      'invalid_expected_revision',
      'expectedRevision must be a positive integer when provided.',
    );
  }

  return withImmediateTransaction((db) => {
    const candidate = db
      .prepare('SELECT * FROM candidates WHERE candidate_id = ?')
      .get(candidateId) as CandidateRow | undefined;
    if (!candidate) {
      throw new ScreeningError(404, 'candidate_not_found', `Unknown candidate "${candidateId}".`);
    }

    if (candidate.consent_status !== 'granted') {
      throw new ScreeningError(
        403,
        'consent_required',
        'Candidate consent must be granted before saving interview responses.',
      );
    }

    const draft = db
      .prepare('SELECT * FROM interview_drafts WHERE candidate_id = ? AND job_id = ?')
      .get(candidateId, jobId) as DraftRow | undefined;
    if (!draft) {
      throw new ScreeningError(
        403,
        'consent_required',
        'No active interview draft exists for this candidate; grant consent first.',
      );
    }

    if (
      input.expectedRevision !== undefined &&
      input.expectedRevision !== draft.draft_revision
    ) {
      throw new ScreeningError(
        409,
        'revision_conflict',
        `Draft is at revision ${draft.draft_revision}, not ${input.expectedRevision}. Refresh and try again.`,
      );
    }

    const now = new Date().toISOString();
    const nextRevision = draft.draft_revision + 1;
    const hadPriorConfirmation = draft.last_confirmed_packet_id !== null;

    db.prepare(
      `INSERT INTO draft_responses (
        candidate_id, job_id, draft_id, question_id, status, response_text, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(draft_id, question_id) DO UPDATE SET
        status = excluded.status,
        response_text = excluded.response_text,
        updated_at = excluded.updated_at`,
    ).run(candidateId, jobId, draft.draft_id, questionId, status, storedText, now);

    db.prepare(
      'UPDATE interview_drafts SET draft_revision = ?, last_confirmed_packet_id = NULL, updated_at = ? WHERE draft_id = ?',
    ).run(nextRevision, now, draft.draft_id);

    return {
      source: 'sandbox' as const,
      sandboxLabel: SANDBOX_RECORD_LABEL,
      candidateId,
      jobId,
      draftId: draft.draft_id,
      draftRevision: nextRevision,
      questionId,
      status,
      responseText: storedText,
      clearedPriorConfirmation: hadPriorConfirmation,
      updatedAt: now,
    };
  });
}

export function submitInterviewPacket(
  input: {
    candidateId: string;
    draftId: string;
    approvedRevision: number;
    confirmationId: string;
  } & Record<string, unknown>,
): PacketReceipt {
  assertNoProhibitedScreeningFields(
    input,
    new Set(['candidateId', 'draftId', 'approvedRevision', 'confirmationId']),
  );

  const candidateId = input.candidateId?.trim();
  const draftId = input.draftId?.trim();
  const confirmationId = input.confirmationId?.trim();
  const approvedRevision = input.approvedRevision;

  if (!candidateId) {
    throw new ScreeningError(400, 'candidate_id_required', 'candidateId is required.');
  }
  if (!draftId) {
    throw new ScreeningError(400, 'draft_id_required', 'draftId is required.');
  }
  if (!confirmationId) {
    throw new ScreeningError(400, 'confirmation_id_required', 'confirmationId is required.');
  }
  if (!Number.isInteger(approvedRevision) || approvedRevision < 1) {
    throw new ScreeningError(
      400,
      'invalid_approved_revision',
      'approvedRevision must be a positive integer matching the confirmed draftRevision.',
    );
  }

  return withImmediateTransaction((db) => {
    const candidate = db
      .prepare('SELECT * FROM candidates WHERE candidate_id = ?')
      .get(candidateId) as CandidateRow | undefined;
    if (!candidate) {
      throw new ScreeningError(404, 'candidate_not_found', `Unknown candidate "${candidateId}".`);
    }

    if (candidate.consent_status !== 'granted') {
      throw new ScreeningError(
        403,
        'consent_required',
        'Active candidate consent is required before submitting to the human review queue.',
      );
    }

    const draft = db
      .prepare('SELECT * FROM interview_drafts WHERE draft_id = ?')
      .get(draftId) as DraftRow | undefined;

    if (!draft) {
      throw new ScreeningError(404, 'draft_not_found', `Interview draft "${draftId}" was not found.`);
    }

    if (draft.candidate_id !== candidateId) {
      throw new ScreeningError(
        403,
        'forbidden_draft_access',
        'Candidates cannot submit another candidate’s interview draft.',
      );
    }

    const existingPacket = db
      .prepare(
        `SELECT * FROM recruiter_packets
         WHERE (candidate_id = ? AND confirmation_id = ?)
            OR (draft_id = ? AND confirmation_id = ?)
         LIMIT 1`,
      )
      .get(candidateId, confirmationId, draftId, confirmationId) as PacketRow | undefined;

    if (existingPacket) {
      if (existingPacket.candidate_id !== candidateId) {
        throw new ScreeningError(
          403,
          'forbidden_packet_access',
          'Packet confirmation belongs to another candidate.',
        );
      }
      if (existingPacket.approved_revision !== approvedRevision) {
        throw new ScreeningError(
          409,
          'confirmation_id_reused',
          `Confirmation ID "${confirmationId}" was already used for revision ${existingPacket.approved_revision}.`,
        );
      }
      return formatPacketReceipt(existingPacket, true);
    }

    if (approvedRevision !== draft.draft_revision) {
      throw new ScreeningError(
        409,
        'stale_revision',
        `Draft is at revision ${draft.draft_revision}, but submission requested revision ${approvedRevision}. Review and confirm the latest revision before submitting.`,
      );
    }

    const approvedPacket = db.prepare(
      'SELECT * FROM recruiter_packets WHERE draft_id = ? AND approved_revision = ? LIMIT 1',
    ).get(draftId, approvedRevision) as PacketRow | undefined;
    if (approvedPacket) return formatPacketReceipt(approvedPacket, true);

    const responses = db
      .prepare('SELECT * FROM draft_responses WHERE draft_id = ?')
      .all(draft.draft_id) as unknown as DraftResponseRow[];

    const answers: PacketAnswerSnapshot[] = buildDraftQuestions(responses).map((entry) => ({
      questionId: entry.questionId,
      order: entry.order,
      topic: entry.topic,
      question: entry.question,
      status: entry.status,
      responseText: entry.responseText,
    }));

    const packetId = `PKT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const submittedAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO recruiter_packets (
        packet_id, confirmation_id, candidate_id, synthetic_candidate_label,
        job_id, question_version, draft_id, approved_revision, answers_json,
        review_status, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_human_review', ?)`,
    ).run(
      packetId,
      confirmationId,
      candidateId,
      candidate.display_label,
      draft.job_id,
      draft.question_version,
      draft.draft_id,
      approvedRevision,
      JSON.stringify(answers),
      submittedAt,
    );

    db.prepare(
      'UPDATE interview_drafts SET last_confirmed_packet_id = ?, updated_at = ? WHERE draft_id = ?',
    ).run(packetId, submittedAt, draft.draft_id);

    const inserted = db
      .prepare('SELECT * FROM recruiter_packets WHERE packet_id = ?')
      .get(packetId) as unknown as PacketRow;

    return formatPacketReceipt(inserted, false);
  });
}

export function getCandidateWorkspace(input: {
  candidateId: string;
  requestedCandidateId?: string;
  requestedPacketId?: string;
  includeRecruiterQueue?: boolean;
}): CandidateWorkspaceSnapshot {
  const candidateId = input.candidateId?.trim();
  if (!candidateId) {
    throw new ScreeningError(400, 'candidate_id_required', 'candidateId is required.');
  }

  if (input.includeRecruiterQueue) {
    throw new ScreeningError(
      403,
      'recruiter_role_required',
      'Candidates cannot access the human recruiter review queue.',
    );
  }

  if (input.requestedCandidateId && input.requestedCandidateId.trim() !== candidateId) {
    throw new ScreeningError(
      403,
      'forbidden_candidate_access',
      'Candidates may only access their own screening workspace.',
    );
  }

  const db = getSandboxDb();

  if (input.requestedPacketId) {
    const packetCheck = db
      .prepare('SELECT * FROM recruiter_packets WHERE packet_id = ?')
      .get(input.requestedPacketId.trim()) as PacketRow | undefined;
    if (packetCheck && packetCheck.candidate_id !== candidateId) {
      throw new ScreeningError(
        403,
        'forbidden_packet_access',
        'Candidates cannot read another candidate’s submitted packet.',
      );
    }
    if (!packetCheck) {
      throw new ScreeningError(
        404,
        'packet_not_found',
        `Packet "${input.requestedPacketId}" was not found.`,
      );
    }
  }

  const candidate = db
    .prepare('SELECT * FROM candidates WHERE candidate_id = ?')
    .get(candidateId) as CandidateRow | undefined;

  if (!candidate) {
    throw new ScreeningError(404, 'candidate_not_found', `Unknown candidate "${candidateId}".`);
  }

  const draftRow = db
    .prepare('SELECT * FROM interview_drafts WHERE candidate_id = ? AND job_id = ?')
    .get(candidateId, candidate.job_id) as DraftRow | undefined;

  let draft: InterviewDraftSnapshot | null = null;
  let retainedRecords = 0;
  let submittedReceipt: PacketReceipt | null = null;

  if (draftRow) {
    const responses = db
      .prepare('SELECT * FROM draft_responses WHERE draft_id = ?')
      .all(draftRow.draft_id) as unknown as DraftResponseRow[];
    retainedRecords = responses.length;
    draft = {
      draftId: draftRow.draft_id,
      jobId: draftRow.job_id,
      questionVersion: draftRow.question_version,
      draftRevision: draftRow.draft_revision,
      createdAt: draftRow.created_at,
      updatedAt: draftRow.updated_at,
      items: buildDraftQuestions(responses),
    };

    if (draftRow.last_confirmed_packet_id) {
      const packetRow = db
        .prepare('SELECT * FROM recruiter_packets WHERE packet_id = ? AND candidate_id = ?')
        .get(draftRow.last_confirmed_packet_id, candidateId) as PacketRow | undefined;
      if (packetRow) {
        submittedReceipt = formatPacketReceipt(packetRow, false);
      }
    }
  }

  return {
    source: 'sandbox',
    sandboxLabel: SANDBOX_RECORD_LABEL,
    candidateId: candidate.candidate_id,
    candidateLabel: candidate.display_label,
    isSynthetic: candidate.is_synthetic === 1,
    consentStatus: candidate.consent_status,
    consentUpdatedAt: candidate.consent_updated_at,
    retainedRecords,
    draft,
    submittedReceipt,
    plan: getInterviewPlan({ jobId: candidate.job_id }),
    updatedAt: new Date().toISOString(),
  };
}

export function listRecruiterQueue(input: {
  viewerRole: string;
  recruiterToken: string;
}): RecruiterQueueResponse {
  if (input.viewerRole !== 'recruiter') {
    throw new ScreeningError(
      403,
      'recruiter_role_required',
      'Recruiter viewer role is required to access the human review queue.',
    );
  }

  if (!verifyRecruiterAccessToken(input.recruiterToken)) {
    throw new ScreeningError(
      403,
      'invalid_recruiter_token',
      'Valid server-verified recruiter access token is required.',
    );
  }

  const db = getSandboxDb();
  const rows = db
    .prepare('SELECT * FROM recruiter_packets ORDER BY submitted_at DESC, rowid DESC')
    .all() as unknown as PacketRow[];

  const packets: RecruiterQueuePacket[] = rows.map((row) => ({
    packetId: row.packet_id,
    syntheticCandidateLabel: row.synthetic_candidate_label,
    jobId: row.job_id,
    questionVersion: row.question_version,
    approvedRevision: row.approved_revision,
    submittedAt: row.submitted_at,
    reviewStatus: 'pending_human_review',
    answers: JSON.parse(row.answers_json) as PacketAnswerSnapshot[],
  }));

  return {
    source: 'sandbox',
    sandboxLabel: SANDBOX_QUEUE_LABEL,
    viewerRole: 'recruiter',
    readOnly: true,
    reviewBoundaryNotice:
      'Human review only. Automated suitability scoring, protected-trait inference, and automated hiring status changes are disabled.',
    packets,
    updatedAt: new Date().toISOString(),
  };
}
