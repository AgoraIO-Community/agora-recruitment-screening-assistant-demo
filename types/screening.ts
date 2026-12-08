export type ConsentDecision = 'granted' | 'declined' | 'withdrawn';
export type ConsentStatus = 'pending' | ConsentDecision;
export type QuestionResponseStatus = 'answered' | 'skipped';
export type PacketAnswerStatus = QuestionResponseStatus | 'unanswered';
export type RecruiterReviewStatus = 'pending_human_review';

export interface InterviewPlanQuestion {
  questionId: string;
  order: number;
  topic: string;
  question: string;
  followUps: readonly string[];
}

export interface InterviewPlan {
  source: 'sandbox';
  sandboxLabel: string;
  jobId: string;
  title: string;
  questionVersion: string;
  timeZone: string;
  requirements: {
    minimumYearsExperience: number;
    requiredSkills: readonly string[];
    availability: string;
  };
  evidenceFramework: readonly string[];
  unknownRoleFacts: readonly string[];
  consentDisclosure: string;
  questions: InterviewPlanQuestion[];
  updatedAt: string;
}

export interface DraftQuestionEntry {
  questionId: string;
  order: number;
  topic: string;
  question: string;
  followUps: readonly string[];
  status: PacketAnswerStatus;
  responseText: string;
  updatedAt: string | null;
}

export interface InterviewDraftSnapshot {
  draftId: string;
  jobId: string;
  questionVersion: string;
  draftRevision: number;
  createdAt: string;
  updatedAt: string;
  items: DraftQuestionEntry[];
}

export interface PacketAnswerSnapshot {
  questionId: string;
  order: number;
  topic: string;
  question: string;
  status: PacketAnswerStatus;
  responseText: string;
}

export interface PacketReceipt {
  source: 'sandbox';
  sandboxLabel: string;
  packetId: string;
  confirmationId: string;
  candidateId: string;
  jobId: string;
  questionVersion: string;
  draftId: string;
  approvedRevision: number;
  reviewStatus: RecruiterReviewStatus;
  answers: PacketAnswerSnapshot[];
  submittedAt: string;
  idempotentReplay: boolean;
}

export interface CandidateWorkspaceSnapshot {
  source: 'sandbox';
  sandboxLabel: string;
  candidateId: string;
  candidateLabel: string;
  isSynthetic: boolean;
  consentStatus: ConsentStatus;
  consentUpdatedAt: string | null;
  retainedRecords: number;
  draft: InterviewDraftSnapshot | null;
  submittedReceipt: PacketReceipt | null;
  plan: InterviewPlan;
  demoSessionToken?: string;
  updatedAt: string;
}

export interface RecruiterQueuePacket {
  packetId: string;
  syntheticCandidateLabel: string;
  jobId: string;
  questionVersion: string;
  approvedRevision: number;
  submittedAt: string;
  reviewStatus: RecruiterReviewStatus;
  answers: PacketAnswerSnapshot[];
}

export interface RecruiterQueueResponse {
  source: 'sandbox';
  sandboxLabel: string;
  viewerRole: 'recruiter';
  readOnly: true;
  reviewBoundaryNotice: string;
  packets: RecruiterQueuePacket[];
  updatedAt: string;
}
