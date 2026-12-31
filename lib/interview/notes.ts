import { cues } from './timing';
import type { InspectionMessage } from '../inspection';
import { factual, type Summary } from './contracts';

export const appendUnique = (value: string, text: string) => {
  const lines = [...value.split('\n'), ...text.split('\n')]
    .map((line) => line.trim())
    .filter(Boolean);
  return [...new Set(lines)].join('\n');
};

// Resolve an exact *whole* finalized turn. Never drop punctuation inside a
// statement, splice speakers, or re-use an earlier claim after a correction.
function whole(text: string) {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ');
}
const skip = /^skip(?: (?:this|that|the) question(?: and keep it unanswered)?)?$/i;
const controls = [
  skip,
  /^(?:repeat(?: (?:your|the) last question)?|pause|stop|request notes|thank you|thanks)$/i,
  /^(?:sync interview topic|refresh interview notes|include the question i skipped)\b/i,
  /^(?:stop|end|finish) (?:the |this |our )?(?:practice |voice )?(?:interview|session|call)\b/i,
  /^(?:move|go|switch|proceed) (?:on|(?:on )?to (?:the )?.*(?:topic|section|question|part))$/i,
  /^(?:show|give|read|present|send|review|summarize)\b.*\b(?:summary|recap|notes|my answers)\b/i,
];
function request(part: string) {
  return part
    .replace(/^(?:(?:can|could|would) (?:you|we|i) )?(?:please )?/i, '')
    .replace(/[.!? ]+$/, '');
}
const correction =
  /^(?:actually\b|correction\b|let me correct\b|i (?:meant|misspoke|need to correct)\b|sorry,? i meant\b)/i;

// Inspect intent by sentence, but always quote and link the entire original turn.
function intent(text: string) {
  const parts = whole(text).split(/(?<=[.!?])\s+/);
  const content = parts.filter((part) => {
    const phrase = request(part);
    return !controls.some((pattern) => pattern.test(phrase));
  });
  const question = content.some((part) => part.endsWith('?'));
  return {
    question,
    hasContent: content.length > 0,
    statement: content.some((part) => !part.endsWith('?')),
    control: parts.length !== content.length,
  };
}

export function requestsSkip(text: string) {
  return whole(text).split(/(?<=[.!?])\s+/).some((part) => skip.test(request(part)));
}

function needsFollowUp(turn: InspectionMessage, history: InspectionMessage[], selected?: Set<string>) {
  if (selected && !selected.has(whole(turn.text))) return false;
  // Consult the adjacent reply only. Later recaps may quote resolved questions.
  const reply = history[history.indexOf(turn) + 1];
  if (reply?.role !== 'agent' || reply.streaming || !reply.text.trim()) return true;
  const text = whole(reply.text).replaceAll('’', "'");
  const unavailable = [
    /\b(?:ask|check with|confirm with|contact|follow up with) (?:the |a |your )?(?:recruiter|hiring team)\b/i,
    /\bnot (?:listed|specified|published|provided|available|disclosed|sure|in the posting)\b/i,
    /\b(?:doesn't|does not|doesn't explicitly) (?:say|mention|list|include|specify|provide)\b/i,
    /\b(?:can't|cannot|couldn't|unable to) (?:confirm|verify|answer|find|provide)\b|\b(?:don't|do not) (?:know|have)\b/i,
  ];
  if (unavailable.some((pattern) => pattern.test(text))) return true;
  // Suppress a stale suggestion after a direct factual response, including
  // responses that end with an invitation to continue the interview.
  const direct = /^(?:yes|no)\b|\b(?:the |this )?(?:posting|role|position|range|team|company) (?:is|includes?|lists?|states?|offers?|requires?|involves?)\b|(?:\$\s?\d|\bUSD\b)/i;
  if (direct.test(text)) return false;
  // Ambiguous replies need an explicit Agent selection or candidate edit.
  return selected !== undefined;
}

export function answers(messages: InspectionMessage[]) {
  const complete = messages.filter(
    (m) =>
      m.role === 'user' &&
      !m.streaming &&
      m.text.trim() &&
      m.text !== '…' &&
      !Object.values(cues).includes(whole(m.text)) &&
      intent(m.text).hasContent &&
      factual(m.text),
  );
  const lastCorrection = complete.reduce(
    (last, m, i) => (correction.test(m.text.trim()) ? i : last),
    0,
  );
  return complete.slice(lastCorrection);
}

export interface Skipped {
  id: string;
  question: string;
  answerId?: string;
}

function completeQuestion(turn: InspectionMessage) {
  return turn.role === 'agent' && !turn.streaming && /[\p{L}\p{N}].*\?$/u.test(whole(turn.text));
}

// A button click can target only the current turn. A voice command or a
// delayed progress update needs the skip immediately after that question.
export function currentQuestion(messages: InspectionMessage[]) {
  const last = messages.at(-1);
  return last && completeQuestion(last) ? last : undefined;
}

export function skipTurn(skips: Skipped[], messages: InspectionMessage[], question?: string) {
  const index = messages.findLastIndex(
    (m) => m.role === 'agent' && (question === undefined || whole(m.text) === whole(question)),
  );
  const turn = messages[index];
  if (!turn || !completeQuestion(turn) || skips.some((s) => s.id === turn.id)) return skips;
  const next = messages[index + 1];
  if (question !== undefined || next) {
    if (next?.role !== 'user' || next.streaming || !requestsSkip(next.text)) return skips;
  }
  return [...skips, { id: turn.id, question: turn.text }];
}

// A caption can still be revised after an interruption. Drop stale quotes.
export function confirmedSkips(skips: Skipped[], messages: InspectionMessage[]) {
  return skips.filter((s) => messages.some(
    (m) => m.id === s.id && completeQuestion(m) && whole(m.text) === whole(s.question),
  ));
}

export function laterAnswers(skip: Skipped, messages: InspectionMessage[]) {
  const position = messages.findIndex((m) => m.id === skip.id && m.role === 'agent');
  if (position < 0) return [];
  const later = messages.slice(position + 1);
  return answers(messages).filter((answer) => later.includes(answer) && intent(answer.text).statement);
}

export function linkAnswer(
  skips: Skipped[],
  messages: InspectionMessage[],
  id: string,
  answerId?: string,
) {
  return skips.map((s) =>
    s.id === id && (!answerId || laterAnswers(s, messages).some((a) => a.id === answerId))
      ? { ...s, answerId }
      : s,
  );
}

export function attributed(notes: Summary, messages: InspectionMessage[], skipped: string) {
  const user = answers(messages);
  function matches(value: string, turns: InspectionMessage[]) {
    const lines = new Set(value.split('\n').map(whole));
    return [
      ...new Set(turns.filter((m) => !m.streaming && lines.has(whole(m.text))).map((m) => m.text)),
    ].join('\n');
  }
  return {
    examples: matches(notes.examples, user),
    preferences: matches(notes.preferences, user),
    unanswered: appendUnique(
      skipped,
      matches(
        notes.unanswered,
        messages.filter((turn, index) => {
          if (!completeQuestion(turn)) return false;
          const reply = messages[index + 1];
          return reply?.role !== 'user' || (!reply.streaming && !intent(reply.text).statement);
        }),
      ),
    ),
    followUp: matches(
      notes.followUp,
      user.filter((m) => intent(m.text).question),
    ),
  };
}

export function draftNotes(messages: InspectionMessage[], recorded: Skipped[], agent?: Summary) {
  const skips = confirmedSkips(recorded, messages);
  const pending = skips.filter((s) => !laterAnswers(s, messages).some((m) => m.id === s.answerId));
  const skipped = pending.map((s) => s.question).join('\n');
  const user = answers(messages);
  const verified = agent ? attributed(agent, messages, '') : null;
  const selected = new Set(verified?.examples.split('\n').map(whole) ?? []);
  const preferences = new Set(verified?.preferences.split('\n').map(whole) ?? []);
  const followUp = verified ? new Set(verified.followUp.split('\n').map(whole)) : undefined;
  const examples: string[] = [];
  const stated: string[] = [];
  const questions: string[] = [];
  for (const m of user) {
    const value = whole(m.text);
    if (!value) continue;
    const { question, statement, control } = intent(value);
    if (question && needsFollowUp(m, messages, followUp)) questions.push(value);
    if (!statement) continue;
    if (
      preferences.has(value) ||
      /\b(?:i prefer|i would prefer|i'd prefer|my preference|i am available|i'm available|i can work (?:in|from|at|on))\b/i.test(
        value,
      )
    )
      stated.push(value);
    else if (!verified?.examples || selected.has(value) || control || skips.some((s) => s.answerId === m.id)) {
      examples.push(value);
    }
  }
  const unique = (lines: string[]) => [...new Set(lines)].join('\n');
  const result: Summary = {
    examples: unique(examples),
    preferences: unique(stated),
    followUp: unique(questions),
    unanswered: skipped,
  };
  if (verified) {
    for (const line of verified.unanswered.split('\n'))
      if (!skips.some((s) => s.question === line))
        result.unanswered = appendUnique(result.unanswered, line);
  }
  return result;
}

export function evidenceFor(
  notes: Summary,
  messages: InspectionMessage[],
  edited: Partial<Summary>,
) {
  const records: { field: keyof Summary; turn: string; speaker: string; quote: string }[] = [];
  for (const field of Object.keys(notes) as (keyof Summary)[]) {
    if (edited[field] !== undefined) continue;
    for (const turn of messages) {
      if (turn.streaming || (field === 'unanswered') !== (turn.role === 'agent')) continue;
      if (notes[field].split('\n').some((line) => line && whole(line) === whole(turn.text)))
        records.push({ field, turn: turn.id, speaker: turn.role, quote: turn.text });
    }
  }
  return records;
}
