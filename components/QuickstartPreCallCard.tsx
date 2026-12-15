'use client';

import { pdfLimit } from '@/lib/interview/runtime';
import { payLabel } from '@/lib/interview/pay';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BriefcaseBusiness, FileText, Loader2, Mic, RefreshCw } from 'lucide-react';
import { Button } from './ui/button';
import { UseCaseRequestLink } from './DemoFeedback';
import type { ScenarioPresentation } from '@/lib/presentation';
import {
  boardUrl,
  fields,
  type StartReview,
  type Job,
  type Profile,
  type Review,
  type Role,
  type Snapshot,
} from '@/lib/interview/contracts';

type Mode = 'Sample' | 'Paste text' | 'Upload PDF';
const date = (time: number) =>
  new Date(time).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
    timeZoneName: 'short',
  });
const fallback = 'Could not process this input. Paste visible work experience or use the sample.';

async function intake(owner: string, input: object) {
  const headers = new Headers({ 'x-interview-owner': owner });
  if (input instanceof File) {
    if (input.size > pdfLimit())
      throw Error(
        'Could not upload this PDF. Use a file up to ' +
          pdfLimit() / 1_000_000 +
          ' MB, paste experience or use Sample.',
      );
    if (!/\.pdf$/i.test(input.name) || input.type !== 'application/pdf') throw Error(fallback);
    headers.set('x-file-extension', '.pdf');
    headers.set('Content-Type', 'application/pdf');
  } else headers.set('Content-Type', 'application/json');
  const response = await fetch('/api/candidate-intake', {
    method: 'POST',
    headers,
    body: input instanceof File ? input : JSON.stringify(input),
    signal: AbortSignal.timeout(18000),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || fallback);
  return result;
}

export function QuickstartPreCallCard({
  scenario,
  isLoading,
  error,
  onStart,
  onBuild,
  onRequestUseCase,
  onClear,
}: {
  scenario: ScenarioPresentation;
  isLoading: boolean;
  error: string | null;
  onStart: (request: StartReview, role: Role) => Promise<void>;
  onRequestUseCase: () => void;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
  onClear: () => void;
}) {
  const owner = useRef('');
  const filePicker = useRef<HTMLInputElement>(null);
  const [board, setBoard] = useState<Snapshot<Job[]> | null>(null);
  const [id, setId] = useState('');
  const [role, setRole] = useState<Role | null>(null);
  const [issue, setIssue] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [mode, setMode] = useState<Mode>('Sample');
  const [review, setReview] = useState<Review | null>(null);
  const [draft, setDraft] = useState<Profile | null>(null);
  const [paste, setPaste] = useState('');
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [consent, setConsent] = useState(false);
  const [expired, setExpired] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const pending = useRef(0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(review?.profile ?? null);
  const busy = checking || isLoading;

  useEffect(() => {
    const controller = new AbortController();
    setBoard(null);
    setIssue('');
    fetch('/api/jobs', { signal: controller.signal })
      .then(async (res) => {
        const list = await res.json();
        if (!res.ok) throw Error();
        if (!controller.signal.aborted) {
          setBoard(list);
          setId((current) =>
            list.data.some((job: Job) => job.id === current) ? current : list.data[0]?.id || '',
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setIssue('Job board unavailable. Retry or check the official board.');
      });
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    setRole(null);
    setConfirmed(false);
    setConsent(false);
    if (!id || !board) return;
    const controller = new AbortController();
    setIssue('');
    fetch('/api/jobs?id=' + id, { signal: controller.signal })
      .then(async (res) => {
        const job = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) setIssue(job.error);
        else setRole(job);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setIssue('Unable to load the posting. Retry or choose another role.');
      });
    return () => controller.abort();
  }, [id, board]);

  useEffect(() => {
    setOutdated(false);
    if (!role) return;
    const remaining = 300000 - (Date.now() - role.fetchedAt);
    const timeout = setTimeout(() => setOutdated(true), Math.max(0, remaining));
    return () => clearTimeout(timeout);
  }, [role]);

  async function processInput(input: object, edit = false) {
    const seq = ++pending.current;
    setMessage('');
    setConfirmed(false);
    setConsent(false);
    setChecking(true);
    if (!edit) {
      setReview(null);
      setDraft(null);
    }
    try {
      const next: Review = await intake(owner.current, input);
      if (pending.current !== seq) return;
      setDraft(next.profile);
      setReview((previous) =>
        edit && previous
          ? {
              ...next,
              omissions: previous.omissions
                .split('. ')
                .filter((part) => !part.endsWith(' missing'))
                .join('. '),
              sources: previous.sources.filter(
                (source) => previous.profile[source.field] === next.profile[source.field],
              ),
            }
          : next,
      );
      setExpired(false);
    } catch (e) {
      if (seq === pending.current)
        setMessage(e instanceof Error && e.message.startsWith('Could') ? e.message : fallback);
    } finally {
      if (seq === pending.current) setChecking(false);
    }
  }

  useEffect(() => {
    owner.current = crypto.randomUUID();
    void processInput({ action: 'sample' });
    const current = pending.current;
    return () => {
      pending.current = current + 1;
    };
  }, []);
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(
      () => {
        setExpired(true);
        setConfirmed(false);
      },
      Math.max(0, review.expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [review]);

  function changeMode(next: Mode) {
    setMode(next);
    setReview(null);
    setDraft(null);
    setPaste('');
    setMessage('');
    setConfirmed(false);
    setConsent(false);
    if (next === 'Sample') void processInput({ action: 'sample' });
  }

  const ready =
    !outdated &&
    role &&
    role.data.id === id &&
    !role.stale &&
    board &&
    !board.stale &&
    confirmed &&
    consent &&
    !dirty &&
    !expired &&
    review &&
    draft;
  async function start() {
    if (!ready || busy || !role || !review || !draft) return;
    const job = { id, hash: role.data.hash };
    setChecking(true);
    setMessage('');
    try {
      await onStart(
        {
          owner: owner.current,
          job,
          consent: true,
          approve: async (connection) => {
            try {
              const { approval } = await intake(owner.current, {
                action: 'approve',
                connection,
                profile: draft,
                confirmed,
                revision: review.revision,
                job,
              });
              return approval;
            } catch {
              setExpired(true);
              setConfirmed(false);
              throw Error();
            }
          },
        },
        role,
      );
    } catch {
      setMessage('Check your details again before starting.');
      setExpired(true);
      setConfirmed(false);
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="demo-welcome interview">
      <h2>{scenario.name}</h2>
      <p className="demo-lead">{scenario.summary}</p>
      <fieldset className="intake-grid" disabled={busy}>
        <section className="interview-card">
          <div className="interview-row">
            <h3>
              <BriefcaseBusiness size={18} /> Choose a role
            </h3>
            <button
              className="text-action"
              type="button"
              onClick={() => {
                setRole(null);
                setConfirmed(false);
                setRefresh((n) => n + 1);
              }}
            >
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
          {board?.data.length ? (
            <select
              aria-label="Agora role"
              value={id}
              onChange={(e) => {
                setId(e.target.value);
                setRole(null);
              }}
            >
              {board.data.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title} · {job.locations.join(', ')}
                </option>
              ))}
            </select>
          ) : null}
          {issue ? (
            <p role="alert">{issue}</p>
          ) : !board || (id && !role) ? (
            <p role="status">Loading public jobs…</p>
          ) : !board.data.length ? (
            <p>No open roles listed.</p>
          ) : null}
          {(outdated || board?.stale || role?.stale) && (
            <p role="alert">Stale snapshot · Availability unknown. Refresh before starting.</p>
          )}
          {role && (
            <div className="posting">
              <strong>{role.data.title}</strong>
              <p>{[role.data.department, ...role.data.locations].filter(Boolean).join(' · ')}</p>
              {role.data.pay.length > 0 && (
                <div className="posting-pay">
                  <h4>Published pay</h4>
                  {role.data.pay.map((range, i) => (
                    <p key={i}>{payLabel(range)}</p>
                  ))}
                </div>
              )}
              <div className="posting-copy" tabIndex={0} aria-label="Job description">
                {role.data.description}
              </div>
              <a href={role.data.url} target="_blank" rel="noreferrer">
                Original posting <ArrowUpRight size={14} />
              </a>
            </div>
          )}
          <div className="interview-row">
            <a href={boardUrl} target="_blank" rel="noreferrer">
              Agora on Rippling <ArrowUpRight size={14} />
            </a>
            {board && <small>Fetched {date(role?.fetchedAt ?? board.fetchedAt)}</small>}
          </div>
        </section>
        <section className="interview-card">
          <div className="interview-row">
            <h3>
              <FileText size={18} /> Review your experience
            </h3>
            <button className="text-action" onClick={onClear}>
              Clear
            </button>
          </div>
          <div className="input-modes">
            {(['Sample', 'Paste text', 'Upload PDF'] as const).map((choice) => (
              <button
                type="button"
                key={choice}
                aria-pressed={mode === choice}
                onClick={() => changeMode(choice)}
              >
                {choice}
              </button>
            ))}
          </div>
          {mode === 'Sample' ? (
            <p>Fictional candidate · Edit any field to practice.</p>
          ) : (
            <p>
              Our server checks your input in memory. Only approved fields go to the interview
              providers. Use anonymized experience. We never fetch LinkedIn profiles or links.
            </p>
          )}
          {mode === 'Paste text' && (
            <>
              <textarea
                autoComplete="off"
                aria-label="Paste experience"
                placeholder="Paste roles, projects, dates and skills"
                maxLength={30000}
                value={paste}
                onChange={(e) => {
                  setPaste(e.target.value);
                  setDraft(null);
                  setReview(null);
                  setConfirmed(false);
                }}
              />
              <Button
                variant="outline"
                disabled={!paste.trim()}
                onClick={() => {
                  void processInput({ action: 'paste', text: paste });
                  setPaste('');
                }}
              >
                Process experience
              </Button>
            </>
          )}
          {mode === 'Upload PDF' && (
            <>
              <p>
                Text PDF or LinkedIn export · Up to {pdfLimit() / 1_000_000} MB, 10 pages and 30,000
                characters. Simple links are discarded. For scans or active documents, paste visible
                text.
              </p>
              <Button variant="outline" onClick={() => filePicker.current?.click()}>
                Choose a text PDF
              </Button>
              <input
                ref={filePicker}
                type="file"
                hidden
                aria-label="Choose résumé PDF"
                accept=".pdf,application/pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void processInput(file);
                }}
              />
            </>
          )}
          {checking && !isLoading && <p role="status">Checking your details…</p>}
          {message && <p role="alert">{message}</p>}
          {draft && review && (
            <>
              <div className="profile-fields">
                {(Object.keys(fields) as (keyof Profile)[]).map((key) => (
                  <label key={key}>
                    {fields[key]}
                    {key === 'experience' || key === 'evidence' ? (
                      <textarea
                        autoComplete="off"
                        aria-label={fields[key]}
                        rows={key === 'evidence' ? 3 : 2}
                        maxLength={key === 'evidence' ? 900 : 480}
                        value={draft[key]}
                        onChange={(e) => {
                          setDraft({ ...draft, [key]: e.target.value });
                          setConfirmed(false);
                        }}
                      />
                    ) : (
                      <input
                        autoComplete="off"
                        aria-label={fields[key]}
                        maxLength={{ name: 60, dates: 160, skills: 320 }[key]}
                        value={draft[key]}
                        onChange={(e) => {
                          setDraft({ ...draft, [key]: e.target.value });
                          setConfirmed(false);
                        }}
                      />
                    )}
                  </label>
                ))}
              </div>
              <small>{review.omissions}</small>
              {review.sources.length > 0 && (
                <details className="profile-sources">
                  <summary>Check extracted lines</summary>
                  <small>
                    Line numbers refer to the extracted text. Edits replace the original references.
                  </small>
                  {review.sources
                    .filter((s) => draft[s.field] === review.profile[s.field])
                    .map(({ field, line, text }, i) => (
                      <p key={i}>
                        <strong>
                          {fields[field]} · Line {line}
                        </strong>{' '}
                        {text}
                      </p>
                    ))}
                </details>
              )}
              {(dirty || expired) && (
                <Button
                  variant="outline"
                  onClick={() => void processInput({ action: 'edit', profile: draft }, true)}
                >
                  Check changes
                </Button>
              )}
              {expired && <p role="alert">Review expired. Check changes to renew it.</p>}
            </>
          )}
        </section>
      </fieldset>
      <div className="approvals">
        <label>
          <input
            type="checkbox"
            disabled={!draft || dirty || expired || busy || !role}
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I reviewed these candidate-provided details for this role. They have not been
          independently verified.
        </label>
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          I agree to a simulated voice interview. Agora and its model providers process my approved
          profile, voice and notes under their retention policies.
        </label>
        <small>
          Practice only. No scoring, application or recruiter record. Reviews expire in 15 minutes.
          Reload or clear to erase page data.
        </small>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="demo-welcome-actions">
        <Button size="lg" disabled={!ready || busy} aria-busy={isLoading} onClick={start}>
          {isLoading ? <Loader2 className="animate-spin" /> : <Mic />}
          {isLoading ? 'Connecting…' : error ? 'Retry interview' : scenario.startLabel}
        </Button>
        <Button size="lg" variant="outline" onClick={onBuild}>
          Build Now
        </Button>
      </div>
      <UseCaseRequestLink onOpen={onRequestUseCase} />
    </section>
  );
}
