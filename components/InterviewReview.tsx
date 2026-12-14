'use client';
import {
  completion,
  summaryLabels,
  factual,
  type Role,
  type Summary,
} from '@/lib/interview/contracts';
import { evidenceFor, laterAnswers, type Skipped } from '@/lib/interview/notes';
import type { InspectionMessage } from '@/lib/inspection';
import { Button } from './ui/button';

export function InterviewReview({
  role,
  notes,
  final,
  onChange,
  onConfirm,
  ending,
  source,
  failure,
  edits,
  turns,
  skips,
  onLink,
}: {
  role: Role;
  notes: Summary;
  final: boolean;
  onChange: (field: keyof Summary, value: string) => void;
  onConfirm: () => void;
  ending: boolean;
  source: string;
  failure: string | null;
  edits: Partial<Summary>;
  turns: InspectionMessage[];
  skips: Skipped[];
  onLink: (id: string, answer: string) => void;
}) {
  const evidence = evidenceFor(notes, turns, edits);
  const valid = Object.values(notes).every((value) => value.split('\n').every(factual));
  function download() {
    const packet = {
      status: completion,
      role: role.data.title,
      source: role.data.url,
      postingHash: role.data.hash,
      fetchedAt: new Date(role.fetchedAt).toISOString(),
      attribution: 'Candidate-reviewed practice notes. Statements are unverified.',
      notes,
      evidence,
      candidateEdited: Object.keys(edits),
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'interview-summary.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section
      className="interview interview-card review-notes"
      id="review"
      aria-label="Interview notes"
    >
      <h3>{final ? completion : 'Review your interview notes'}</h3>
      <p>
        {role.data.title} · {final ? 'Candidate-reviewed practice notes' : source}
      </p>
      {!final && (
        <small>
          Compare these statements with the transcript. Correct missing details. Link any skipped
          question you answered later.
        </small>
      )}
      {!final &&
        skips.map((skip) => {
          const later = laterAnswers(skip, turns);
          return (
            <label className="skip-link" key={skip.id}>
              Skipped · {skip.question}
              <select
                disabled={ending}
                value={later.some((a) => a.id === skip.answerId) ? skip.answerId : ''}
                onChange={(e) => onLink(skip.id, e.target.value)}
                aria-label={'Later answer for ' + skip.question}
              >
                <option value="">Still unanswered</option>
                {later.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.text}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      <div className="notes-fields">
        {(Object.keys(summaryLabels) as (keyof Summary)[]).map((key) => (
          <label key={key}>
            {summaryLabels[key]}
            {final ? (
              <span>{notes[key] || 'None recorded'}</span>
            ) : (
              <textarea
                aria-label={summaryLabels[key]}
                rows={3}
                disabled={ending}
                value={notes[key]}
                onChange={(e) => onChange(key, e.target.value)}
              />
            )}
            {edits[key] !== undefined && <small>Edited by you</small>}
          </label>
        ))}
      </div>
      {evidence.length > 0 && (
        <details className="profile-sources">
          <summary>Check transcript evidence ({evidence.length})</summary>
          {evidence.map((e) => (
            <p key={e.field + e.turn}>
              <strong>
                {summaryLabels[e.field]} · {e.speaker === 'agent' ? 'Interviewer' : 'You'} · Turn{' '}
                {turns.findIndex((m) => m.id === e.turn) + 1}
              </strong>{' '}
              {e.quote}
            </p>
          ))}
        </details>
      )}
      {failure && <p role="alert">{failure}</p>}
      {!valid && (
        <p role="alert">Remove ratings, decisions, submission claims or links before confirming.</p>
      )}
      {final ? (
        <Button onClick={download}>Download summary</Button>
      ) : (
        <Button
          disabled={ending || !valid || !Object.values(notes).some((s) => s.trim())}
          onClick={onConfirm}
        >
          Confirm and end interview
        </Button>
      )}
    </section>
  );
}
