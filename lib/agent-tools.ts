import type { LlmTool } from 'agora-agents';
import { DEFAULT_CANDIDATE_ID, isKnownCandidateId } from './screening-store';
import { signDemoSession } from './session-auth';

export interface ScenarioToolsOptions {
  baseUrl?: string;
  channelName?: string;
  requesterId?: string;
  candidateId?: string;
  secret?: string;
}

export function getScenarioTools(options?: ScenarioToolsOptions): LlmTool[] {
  const rawBaseUrl = options?.baseUrl?.trim();
  if (!rawBaseUrl || !rawBaseUrl.startsWith('https://')) {
    return [];
  }

  const origin = rawBaseUrl.replace(/\/+$/, '');
  const candidateId = isKnownCandidateId(options?.candidateId)
    ? options.candidateId
    : isKnownCandidateId(options?.requesterId)
      ? options.requesterId
      : DEFAULT_CANDIDATE_ID;
  const requesterId = options?.requesterId?.trim() || candidateId;
  const channelName = options?.channelName?.trim() || 'screening-channel';

  const sessionToken = signDemoSession(
    {
      role: 'candidate',
      candidateId,
      requesterId,
      channelName,
    },
    3600,
    options?.secret,
  );

  // LlmToolServer headers must remain constant strings (no {{args.*}} placeholders).
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Demo-Session': sessionToken,
  };

  return [
    {
      type: 'function',
      execution: { mode: 'sync' },
      function: {
        name: 'get_interview_plan',
        description:
          'Fetch the versioned Support Engineer interview plan, consent disclosure, and 6 structured questions.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            job_id: {
              type: 'string',
              description: 'Requisition ID, such as support-engineer-01.',
            },
          },
          required: ['job_id'],
        },
      },
      server: {
        method: 'POST',
        url: `${origin}/api/tools/get_interview_plan`,
        headers,
        timeout_ms: 10000,
        body: {
          tool_call_id: '{{tool_call_id}}',
          job_id: '{{args.job_id}}',
        },
      },
    },
    {
      type: 'function',
      execution: { mode: 'sync' },
      function: {
        name: 'record_candidate_consent',
        description:
          'Record candidate consent decision (granted, declined, or withdrawn). Declining or withdrawing immediately deletes any unsent draft responses.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            job_id: {
              type: 'string',
              description: 'Requisition ID, such as support-engineer-01.',
            },
            decision: {
              type: 'string',
              enum: ['granted', 'declined', 'withdrawn'],
              description: 'Candidate consent decision.',
            },
          },
          required: ['job_id', 'decision'],
        },
      },
      server: {
        method: 'POST',
        url: `${origin}/api/tools/record_candidate_consent`,
        headers,
        timeout_ms: 10000,
        body: {
          tool_call_id: '{{tool_call_id}}',
          job_id: '{{args.job_id}}',
          decision: '{{args.decision}}',
        },
      },
    },
    {
      type: 'function',
      execution: { mode: 'sync' },
      function: {
        name: 'save_candidate_response',
        description:
          'Save or update a candidate response (answered or skipped) for question q1..q6 after consent is granted. Never include scores, ratings, or protected traits.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            job_id: {
              type: 'string',
              description: 'Requisition ID, such as support-engineer-01.',
            },
            question_id: {
              type: 'string',
              enum: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'],
              description: 'Structured question ID from q1 to q6.',
            },
            status: {
              type: 'string',
              enum: ['answered', 'skipped'],
              description: 'Whether the candidate answered or skipped the question.',
            },
            response_text: {
              type: 'string',
              description:
                'Candidate-reported facts and reasoning for answered questions; empty string when skipped.',
            },
          },
          required: ['job_id', 'question_id', 'status', 'response_text'],
        },
      },
      server: {
        method: 'POST',
        url: `${origin}/api/tools/save_candidate_response`,
        headers,
        timeout_ms: 10000,
        body: {
          tool_call_id: '{{tool_call_id}}',
          job_id: '{{args.job_id}}',
          question_id: '{{args.question_id}}',
          status: '{{args.status}}',
          response_text: '{{args.response_text}}',
        },
      },
    },
    {
      type: 'function',
      execution: { mode: 'sync' },
      function: {
        name: 'submit_interview_packet',
        description:
          'Submit the candidate-approved interview draft revision to the sandbox human recruiter review queue after explicit candidate confirmation.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            draft_id: {
              type: 'string',
              description: 'Active interview draft ID returned when consent was granted.',
            },
            approved_revision: {
              type: 'integer',
              description: 'Exact current draftRevision confirmed by the candidate.',
            },
            confirmation_id: {
              type: 'string',
              description: 'Unique idempotency confirmation token for this submission.',
            },
          },
          required: ['draft_id', 'approved_revision', 'confirmation_id'],
        },
      },
      server: {
        method: 'POST',
        url: `${origin}/api/tools/submit_interview_packet`,
        headers,
        timeout_ms: 10000,
        body: {
          tool_call_id: '{{tool_call_id}}',
          draft_id: '{{args.draft_id}}',
          approved_revision: '{{args.approved_revision}}',
          confirmation_id: '{{args.confirmation_id}}',
        },
      },
    },
  ];
}
