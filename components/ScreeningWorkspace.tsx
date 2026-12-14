'use client';

import { openBrowserWorkspace } from '@/lib/browser-workspace';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Trash2,
} from 'lucide-react';
import type {
  CandidateWorkspaceSnapshot,
  ConsentDecision,
  RecruiterQueueResponse,
} from '@/types/screening';
import { Alert, AlertDescription } from './ui/alert';
import { Button } from './ui/button';

export interface ScreeningWorkspaceProps {
  channel?: string;
  participantId?: string;
  active?: boolean;
  selectedCandidateId?: string;
  onCandidateChange?: (candidateId: string) => void;
}

type ViewerMode = 'candidate' | 'recruiter';

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/New_York',
  }).format(parsed);
}

function consentStatusLabel(status: CandidateWorkspaceSnapshot['consentStatus']): string {
  switch (status) {
    case 'granted':
      return 'Consent granted';
    case 'declined':
      return 'Declined (0 records retained)';
    case 'withdrawn':
      return 'Withdrawn (draft purged · 0 records retained)';
    default:
      return 'Consent pending';
  }
}

export function ScreeningWorkspace({
  channel,
  participantId,
  active = false,
  selectedCandidateId,
  onCandidateChange,
}: ScreeningWorkspaceProps) {
  const [viewerMode, setViewerMode] = useState<ViewerMode>('candidate');
  const activeCandidateId = selectedCandidateId ?? '';
  const [recruiterCredential, setRecruiterCredential] = useState('');
  const [workspace, setWorkspace] = useState<CandidateWorkspaceSnapshot | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [recruiterQueue, setRecruiterQueue] = useState<RecruiterQueueResponse | null>(null);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [mutatingKey, setMutatingKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [lastSubmittedIdempotent, setLastSubmittedIdempotent] = useState(false);

  const pendingEdits = useRef<Record<string, string>>({});
  const textareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  const syncDraftEdits = useCallback((snapshot: CandidateWorkspaceSnapshot) => {
    if (!snapshot.draft) {
      pendingEdits.current = {};
      setDraftEdits({});
      return;
    }
    const next: Record<string, string> = {};
    for (const item of snapshot.draft.items) {
      if (pendingEdits.current[item.questionId] === item.responseText) {
        delete pendingEdits.current[item.questionId];
      }
      next[item.questionId] = pendingEdits.current[item.questionId] ?? item.responseText;
    }
    setDraftEdits(next);
  }, []);

  const loadCandidateWorkspace = useCallback(
    async (candidateId: string, tokenOverride?: string | null) => {
      setLoading(true);
      setErrorMessage(null);
      try {
        const headers: Record<string, string> = {};
        if (tokenOverride) {
          headers['X-Demo-Session'] = tokenOverride;
        }
        const query = new URLSearchParams(candidateId ? { candidateId } : {});
        if (channel) query.set('channel', channel);
        let data: CandidateWorkspaceSnapshot;
        if (!candidateId && !tokenOverride) {
          data = await openBrowserWorkspace();
        } else {
          const response = await fetch(`/api/workspace?${query.toString()}`, { headers, cache: 'no-store' });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.message || payload.error || 'Could not load screening workspace.');
          data = payload;
        }
        onCandidateChange?.(data.candidateId);
        setWorkspace(data);
        setSessionToken(data.demoSessionToken ?? null);
        syncDraftEdits(data);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Could not load screening workspace.',
        );
      } finally {
        setLoading(false);
      }
    },
    [channel, syncDraftEdits, onCandidateChange],
  );

  const loadRecruiterQueue = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetch('/api/recruiter', {
        headers: {
          'X-Viewer-Role': 'recruiter',
          'X-Recruiter-Token': recruiterCredential,
        },
        cache: 'no-store',
      });
      const data = (await response.json()) as RecruiterQueueResponse & {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(data.message || data.error || 'Could not load recruiter queue.');
      }
      setRecruiterQueue(data);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not load recruiter queue.',
      );
    } finally {
      setLoading(false);
    }
  }, [recruiterCredential]);

  useEffect(() => {
    if (viewerMode === 'candidate') {
      void loadCandidateWorkspace(activeCandidateId);
    } else {
      setRecruiterQueue(null);
    }
  }, [viewerMode, activeCandidateId, loadCandidateWorkspace]);

  // Keep the candidate draft synchronized when a live voice session invokes tools.
  useEffect(() => {
    if (!active || viewerMode !== 'candidate') return;
    const timer = window.setInterval(() => {
      void loadCandidateWorkspace(activeCandidateId, sessionToken);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [active, viewerMode, activeCandidateId, sessionToken, loadCandidateWorkspace]);

  const handleSelectRecruiter = () => {
    setErrorMessage(null);
    setStatusNotice(null);
    setSessionToken(null);
    setViewerMode('recruiter');
  };

  const postWorkspaceAction = async (
    key: string,
    payload: Record<string, unknown>,
  ) => {
    setMutatingKey(key);
    setErrorMessage(null);
    setStatusNotice(null);
    setLastSubmittedIdempotent(false);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (sessionToken) {
        headers['X-Demo-Session'] = sessionToken;
      }
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          candidateId: activeCandidateId,
          ...payload,
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        message?: string;
        workspace?: CandidateWorkspaceSnapshot;
        demoSessionToken?: string;
        purged?: boolean;
        idempotentReplay?: boolean;
        packetId?: string;
        clearedPriorConfirmation?: boolean;
      };
      if (!response.ok) {
        throw new Error(data.message || data.error || 'Action failed.');
      }
      if (data.workspace) {
        setWorkspace(data.workspace);
        syncDraftEdits(data.workspace);
      }
      if (data.demoSessionToken) {
        setSessionToken(data.demoSessionToken);
      }
      return data;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Action failed.');
      return null;
    } finally {
      setMutatingKey(null);
    }
  };

  const handleConsent = async (decision: ConsentDecision) => {
    const result = await postWorkspaceAction(`consent:${decision}`, {
      action: 'record_consent',
      jobId: workspace?.plan.jobId ?? 'support-engineer-01',
      decision,
    });
    if (!result) return;
    if (decision === 'granted') {
      setStatusNotice('Consent granted. You can now draft, skip, or edit responses before submitting.');
    } else if (decision === 'declined') {
      setStatusNotice('Consent declined. All unsent draft records were purged (0 retained).');
    } else {
      setStatusNotice('Consent withdrawn. Unsent draft responses were immediately deleted (0 retained).');
    }
  };

  const handleSaveResponse = async (
    questionId: string,
    status: 'answered' | 'skipped',
  ) => {
    if (!workspace?.draft) return;
    const responseText = status === 'skipped' ? '' : (draftEdits[questionId] ?? '');
    const result = await postWorkspaceAction(`question:${questionId}:${status}`, {
      action: 'save_response',
      jobId: workspace.plan.jobId,
      questionId,
      status,
      responseText,
      expectedRevision: workspace.draft.draftRevision,
    });
    if (!result) return;
    if (status === 'skipped') {
      delete pendingEdits.current[questionId];
      setDraftEdits((prev) => ({ ...prev, [questionId]: '' }));
    }
    if (result.clearedPriorConfirmation) {
      setStatusNotice(
        `Updated ${questionId.toUpperCase()} (${status}). Prior submission receipt cleared — review and confirm the updated draft revision before submitting.`,
      );
    } else {
      setStatusNotice(
        status === 'skipped'
          ? `Marked ${questionId.toUpperCase()} as skipped.`
          : `Saved response for ${questionId.toUpperCase()}.`,
      );
    }
  };

  const handleRevisitQuestion = (questionId: string) => {
    const field = textareaRefs.current[questionId];
    if (field) {
      field.focus();
      field.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleSubmitPacket = async () => {
    if (!workspace?.draft) return;
    if (Object.keys(pendingEdits.current).length) {
      setErrorMessage('Save or skip your edited answers before submitting.');
      return;
    }
    const confirmationId = `CONF-${workspace.draft.draftId}-R${workspace.draft.draftRevision}`;
    const result = await postWorkspaceAction('submit_packet', {
      action: 'submit_packet',
      draftId: workspace.draft.draftId,
      approvedRevision: workspace.draft.draftRevision,
      confirmationId,
    });
    if (!result) return;
    setLastSubmittedIdempotent(Boolean(result.idempotentReplay));
    setStatusNotice(
      result.idempotentReplay
        ? `Packet ${result.packetId} was already submitted for this approved revision (no duplicate created).`
        : `Submitted candidate-approved packet ${result.packetId} to the human recruiter review queue.`,
    );
  };

  const progressCounts = useMemo(() => {
    const items = workspace?.draft?.items ?? [];
    let answered = 0;
    let skipped = 0;
    let unanswered = 0;
    for (const item of items) {
      if (item.status === 'answered') answered += 1;
      else if (item.status === 'skipped') skipped += 1;
      else unanswered += 1;
    }
    return { answered, skipped, unanswered, total: items.length || 6 };
  }, [workspace]);

  return (
    <section
      className="screening-workspace"
      aria-label="Recruitment screening sandbox workspace"
    >
      <div className="screening-identity-bar">
        <div className="screening-identity-copy">
          <span className="screening-badge screening-badge-sandbox">
            Sandbox — simulated records
          </span>
          <span className="screening-scope-note">
            {viewerMode === 'recruiter'
              ? 'Authorized recruiter read-only role · No candidate editing or automated scoring'
              : `Scoped to ${activeCandidateId} · Cross-candidate & queue requests blocked (403)`}
          </span>
        </div>
        <div
          className="screening-identity-controls"
          role="group"
          aria-label="Switch sandbox identity or role"
        >
          <Button size="sm" onClick={() => { setViewerMode('candidate'); setRecruiterCredential(''); setRecruiterQueue(null); }}>Candidate workspace</Button>
          {viewerMode === 'recruiter' && <label>Recruiter access token <input type="password" value={recruiterCredential} onChange={(event) => { setRecruiterCredential(event.target.value); setRecruiterQueue(null); }} /></label>}
          <Button
            size="sm"
            variant={viewerMode === 'recruiter' ? 'default' : 'outline'}
            aria-pressed={viewerMode === 'recruiter'}
            onClick={handleSelectRecruiter}
          >
            <Eye data-icon="inline-start" />
            Authorized Recruiter View (read-only)
          </Button>
        </div>
      </div>

      {errorMessage ? (
        <Alert variant="destructive" className="screening-alert">
          <ShieldAlert />
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      {statusNotice ? (
        <Alert className="screening-alert">
          <CheckCircle2 />
          <AlertDescription>{statusNotice}</AlertDescription>
        </Alert>
      ) : null}

      {viewerMode === 'candidate' ? (
        <div className="screening-candidate-grid">
          <div className="screening-section-header">
            <div>
              <h2>
                {workspace?.plan.title ?? 'Support Engineer'} — Candidate Screening Draft
              </h2>
              <p className="demo-note">
                Requisition <code className="screening-mono">{workspace?.plan.jobId ?? 'support-engineer-01'}</code>
                {' · '}Question version{' '}
                <code className="screening-mono">{workspace?.plan.questionVersion ?? '—'}</code>
                {workspace?.draft ? (
                  <>
                    {' · '}Draft <code className="screening-mono">{workspace.draft.draftId}</code>{' '}
                    (rev {workspace.draft.draftRevision})
                  </>
                ) : null}
                {active && channel ? (
                  <>
                    {' · '}Live call <code className="screening-mono">{channel}</code>
                    {participantId ? ` (UID ${participantId})` : ''}
                  </>
                ) : null}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void loadCandidateWorkspace(activeCandidateId, sessionToken)}
            >
              <RefreshCw data-icon="inline-start" />
              Refresh draft
            </Button>
          </div>

          {/* 1. Notice & Consent Gate */}
          <section className="screening-card" aria-labelledby="consent-gate-heading">
            <div className="screening-card-header">
              <div>
                <h3 id="consent-gate-heading">1. Notice &amp; Consent Gate</h3>
                <p className="screening-card-subtitle">
                  Human-only review policy and explicit consent control
                </p>
              </div>
              <span
                className={`screening-badge ${
                  workspace?.consentStatus === 'granted'
                    ? 'screening-badge-success'
                    : workspace?.consentStatus === 'declined' ||
                        workspace?.consentStatus === 'withdrawn'
                      ? 'screening-badge-danger'
                      : 'screening-badge-neutral'
                }`}
              >
                {workspace ? consentStatusLabel(workspace.consentStatus) : 'Loading…'}
              </span>
            </div>

            <p className="screening-disclosure">
              {workspace?.plan.consentDisclosure ??
                'Participation is optional. All hiring review is human-only with zero automated scoring or protected-trait inference.'}
            </p>

            <div className="screening-boundary-pills">
              <span className="screening-badge screening-badge-neutral">
                <ShieldCheck className="screening-inline-icon" />
                Human-only hiring review
              </span>
              <span className="screening-badge screening-badge-neutral">
                Zero automated suitability scoring
              </span>
              <span className="screening-badge screening-badge-neutral">
                Retained draft responses: {workspace?.retainedRecords ?? 0}
              </span>
            </div>

            <div className="screening-action-row">
              <Button
                size="sm"
                disabled={
                  mutatingKey !== null || workspace?.consentStatus === 'granted'
                }
                onClick={() => void handleConsent('granted')}
              >
                Grant consent &amp; begin
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={mutatingKey !== null}
                onClick={() => void handleConsent('declined')}
              >
                Decline consent
              </Button>
              <Button
                size="sm"
                variant="destructive"
                disabled={
                  mutatingKey !== null ||
                  (workspace?.consentStatus !== 'granted' && !workspace?.draft)
                }
                onClick={() => void handleConsent('withdrawn')}
              >
                <Trash2 data-icon="inline-start" />
                Withdraw &amp; purge unsent draft
              </Button>
            </div>
          </section>

          {/* 2. 6-Question Progress Checklist */}
          <section className="screening-card" aria-labelledby="checklist-heading">
            <div className="screening-card-header">
              <div>
                <h3 id="checklist-heading">2. 6-Question Progress Checklist</h3>
                <p className="screening-card-subtitle">
                  {progressCounts.answered} answered · {progressCounts.skipped} skipped ·{' '}
                  {progressCounts.unanswered} unanswered
                </p>
              </div>
              <span className="screening-badge screening-badge-neutral">
                Version {workspace?.plan.questionVersion ?? '—'}
              </span>
            </div>

            {workspace?.consentStatus !== 'granted' || !workspace.draft ? (
              <div className="screening-locked-state">
                <Lock className="screening-inline-icon" />
                <p>
                  Draft storage is locked ({workspace ? consentStatusLabel(workspace.consentStatus) : 'pending'}).
                  Select <strong>Grant consent &amp; begin</strong> above to unlock the 6-question draft.
                </p>
              </div>
            ) : (
              <ol className="screening-question-list">
                {workspace.draft.items.map((item) => {
                  const localValue = draftEdits[item.questionId] ?? '';
                  const isDirty = localValue.trim() !== item.responseText.trim();
                  return (
                    <li key={item.questionId} className="screening-question-item">
                      <div className="screening-question-top">
                        <div>
                          <span className="screening-question-id">
                            Q{item.order} · {item.topic}
                          </span>
                          <h4>{item.question}</h4>
                        </div>
                        <span
                          className={`screening-badge ${
                            item.status === 'answered'
                              ? 'screening-badge-success'
                              : item.status === 'skipped'
                                ? 'screening-badge-warning'
                                : 'screening-badge-neutral'
                          }`}
                        >
                          {item.status === 'answered'
                            ? 'Answered'
                            : item.status === 'skipped'
                              ? 'Skipped'
                              : 'Unanswered'}
                        </span>
                      </div>

                      {item.followUps.length > 0 ? (
                        <ul className="screening-followups">
                          {item.followUps.map((followUp) => (
                            <li key={followUp}>{followUp}</li>
                          ))}
                        </ul>
                      ) : null}

                      <label
                        className="sr-only"
                        htmlFor={`draft-${item.questionId}`}
                      >
                        Response for {item.topic}
                      </label>
                      <textarea
                        id={`draft-${item.questionId}`}
                        ref={(el) => {
                          textareaRefs.current[item.questionId] = el;
                        }}
                        className="screening-textarea"
                        rows={3}
                        placeholder="Summarize your personal role, diagnostic observations, action taken, and verification..."
                        value={localValue}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === item.responseText) delete pendingEdits.current[item.questionId];
                          else pendingEdits.current[item.questionId] = value;
                          setDraftEdits((prev) => ({ ...prev, [item.questionId]: value }));
                        }}
                      />

                      <div className="screening-question-actions">
                        <Button
                          size="sm"
                          disabled={mutatingKey !== null || localValue.trim().length === 0}
                          onClick={() => void handleSaveResponse(item.questionId, 'answered')}
                        >
                          {item.status === 'answered' || isDirty
                            ? 'Save response'
                            : 'Update response'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={mutatingKey !== null}
                          onClick={() => void handleSaveResponse(item.questionId, 'skipped')}
                        >
                          <SkipForward data-icon="inline-start" />
                          Skip
                        </Button>
                        {item.status !== 'unanswered' ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRevisitQuestion(item.questionId)}
                          >
                            Revisit
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {/* 3. Review & Submit Packet */}
          <section className="screening-card" aria-labelledby="submit-packet-heading">
            <div className="screening-card-header">
              <div>
                <h3 id="submit-packet-heading">3. Review &amp; Submit Packet</h3>
                <p className="screening-card-subtitle">
                  Confirm exact question version and candidate-approved answers before sending
                </p>
              </div>
              {workspace?.draft ? (
                <span className="screening-badge screening-badge-neutral">
                  Draft rev {workspace.draft.draftRevision}
                </span>
              ) : null}
            </div>

            {workspace?.consentStatus !== 'granted' || !workspace.draft ? (
              <p className="demo-note">
                Grant consent and review your responses above to prepare an immutable submission packet.
              </p>
            ) : (
              <>
                <div className="screening-preview-summary">
                  <div className="screening-preview-meta">
                    <span>
                      Question version:{' '}
                      <strong className="screening-mono">
                        {workspace.draft.questionVersion}
                      </strong>
                    </span>
                    <span>
                      Draft ID:{' '}
                      <strong className="screening-mono">{workspace.draft.draftId}</strong>
                    </span>
                    <span>
                      Approved revision:{' '}
                      <strong className="screening-mono">
                        {workspace.draft.draftRevision}
                      </strong>
                    </span>
                  </div>
                  <ul className="screening-preview-list">
                    {workspace.draft.items.map((item) => (
                      <li key={item.questionId}>
                        <div className="screening-preview-row">
                          <strong>
                            Q{item.order} · {item.topic}
                          </strong>
                          <span className="screening-mono">{item.status}</span>
                        </div>
                        <p>
                          {item.status === 'answered'
                            ? item.responseText
                            : item.status === 'skipped'
                              ? 'Explicitly skipped by candidate.'
                              : 'Unanswered.'}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="screening-action-row">
                  <Button
                    disabled={mutatingKey !== null}
                    onClick={() => void handleSubmitPacket()}
                  >
                    Approve &amp; Submit to Human Recruiter Queue (Sandbox)
                  </Button>
                </div>

                {workspace.submittedReceipt ? (
                  <div className="screening-receipt" role="status">
                    <div className="screening-card-header">
                      <div>
                        <strong>
                          Submission receipt:{' '}
                          <span className="screening-mono">
                            {workspace.submittedReceipt.packetId}
                          </span>
                        </strong>
                        <p className="demo-note">
                          Question version{' '}
                          <code className="screening-mono">
                            {workspace.submittedReceipt.questionVersion}
                          </code>
                          {' · '}Approved revision {workspace.submittedReceipt.approvedRevision}
                          {' · '}Submitted {formatTimestamp(workspace.submittedReceipt.submittedAt)}
                          {lastSubmittedIdempotent ? ' · Idempotent replay confirmed' : ''}
                        </p>
                      </div>
                      <span className="screening-badge screening-badge-success">
                        Pending human review — no automated score
                      </span>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      ) : (
        <div className="screening-recruiter-view">
          <div className="screening-section-header">
            <div>
              <h2>Human Recruiter Review Queue (Read-Only Sandbox)</h2>
              <p className="demo-note">
                {recruiterQueue?.reviewBoundaryNotice ??
                  'Human review only. Automated suitability scoring, protected-trait inference, and automated hiring status changes are disabled.'}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void loadRecruiterQueue()}
            >
              <RefreshCw data-icon="inline-start" />
              Refresh queue
            </Button>
          </div>

          {!recruiterQueue ? <p>Enter your recruiter credential and choose Refresh queue.</p> : recruiterQueue.packets.length === 0 ? (
            <section className="screening-card">
              <p className="demo-note">
                No candidate-approved packets have been submitted yet. Switch to a synthetic candidate above, grant consent, and submit a reviewed draft to inspect it here.
              </p>
            </section>
          ) : (
            <div className="screening-packet-list">
              {recruiterQueue.packets.map((packet) => (
                <article key={packet.packetId} className="screening-card">
                  <div className="screening-card-header">
                    <div>
                      <h3>
                        {packet.syntheticCandidateLabel}{' '}
                        <span className="screening-mono">{packet.packetId}</span>
                      </h3>
                      <p className="screening-card-subtitle">
                        Requisition <code className="screening-mono">{packet.jobId}</code>
                        {' · '}Question version{' '}
                        <code className="screening-mono">{packet.questionVersion}</code>
                        {' · '}Approved rev {packet.approvedRevision}
                        {' · '}Submitted {formatTimestamp(packet.submittedAt)}
                      </p>
                    </div>
                    <span className="screening-badge screening-badge-neutral">
                      Pending human review — no automated score
                    </span>
                  </div>

                  <ul className="screening-preview-list">
                    {packet.answers.map((answer) => (
                      <li key={answer.questionId}>
                        <div className="screening-preview-row">
                          <strong>
                            Q{answer.order} · {answer.topic}
                          </strong>
                          <span
                            className={`screening-badge ${
                              answer.status === 'answered'
                                ? 'screening-badge-success'
                                : answer.status === 'skipped'
                                  ? 'screening-badge-warning'
                                  : 'screening-badge-neutral'
                            }`}
                          >
                            {answer.status === 'answered'
                              ? 'Answered'
                              : answer.status === 'skipped'
                                ? 'Skipped'
                                : 'Unanswered'}
                          </span>
                        </div>
                        <p>
                          {answer.status === 'answered'
                            ? answer.responseText
                            : answer.status === 'skipped'
                              ? 'Candidate skipped this question.'
                              : 'No response provided.'}
                        </p>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
