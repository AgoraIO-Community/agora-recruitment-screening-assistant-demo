'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RTMClient, RTMEvents } from 'agora-rtm';
import type { AgoraTokenData } from '@/types/conversation';
import type { InspectionMessage } from '@/lib/inspection';
import { clockPhase, cues, secondsLeft } from '@/lib/interview/timing';
import { openEvent } from '@/lib/interview/delivery';
import {
  confirmedSkips,
  currentQuestion,
  draftNotes,
  linkAnswer,
  requestsSkip,
  skipTurn,
  type Skipped,
} from '@/lib/interview/notes';
import { type Summary, type topics } from '@/lib/interview/contracts';

type Command = keyof typeof cues | 'Skip' | 'Repeat' | 'Request notes' | 'Sync topic';
const commands: Record<Command, string> = {
  ...cues,
  Skip: 'Skip this question and keep it unanswered.',
  Repeat: 'Please repeat your last question.',
  'Request notes': 'Refresh interview notes. Please present my factual summary again for review.',
  'Sync topic':
    'Sync interview topic. Please re-send current progress and outstanding skipped questions. Also present a fresh factual summary.',
};

export function useInterview(
  data: AgoraTokenData | null,
  rtm: RTMClient | null,
  turns: InspectionMessage[],
  seconds: number,
  ending: boolean,
  stop: () => Promise<void>,
  onIssue: (source: 'transport', code: string) => void,
) {
  const [topic, setTopic] = useState<(typeof topics)[number]>('Background');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<Summary>();
  const [edits, setEdits] = useState<Partial<Summary>>({});
  const [skips, setSkips] = useState<Skipped[]>([]);
  const [offline, setOffline] = useState(false);
  const messages = useRef(turns);
  const editing = useRef(false);
  const prompted = useRef(new Set<string>());
  const retryAt = useRef(0);
  const events = useRef({ seen: new Set<string>(), highest: 0, progress: 0, summary: 0 });
  const stopped = useRef(ending);
  const missingSubscription = useRef<{ pending?: Promise<unknown> } | null>(null);
  const activeCall = useRef(data);
  useEffect(() => {
    activeCall.current = data;
    missingSubscription.current = null;
    return () => {
      activeCall.current = null;
    };
  }, [data]);

  useEffect(() => {
    stopped.current = ending;
  }, [ending]);

  useEffect(() => {
    messages.current = turns;
    const last = turns.at(-1);
    if (
      data &&
      last?.role === 'user' &&
      !last.streaming &&
      requestsSkip(last.text)
    ) {
      setSkips((current) => skipTurn(current, turns));
    }
  }, [turns, data]);

  const command = useCallback(
    async (action: Command) => {
      const timing = action === 'minute' || action === 'closing';
      const active = () => {
        if (!data || stopped.current || activeCall.current !== data) return false;
        const remaining = secondsLeft(data.deadlineAt, Date.now());
        return timing ? clockPhase(remaining) === action : remaining > 30;
      };
      if (!data || !rtm || !active()) return;
      const snapshot = messages.current;
      const moveOn = action === 'Skip' && !currentQuestion(snapshot);
      const missing = missingSubscription.current;
      try {
        if (missing) {
          missing.pending ??= rtm.subscribe(data.channel);
          await missing.pending;
          if (missingSubscription.current === missing) missingSubscription.current = null;
          if (!active() || missingSubscription.current) return;
        }
        if (action === 'Sync topic' && !data.deliveryKey) return;
        const { AgoraVoiceAI, ChatMessageType, ChatMessagePriority } = await import(
          'agora-agent-client-toolkit'
        );
        if (!active()) return;
        await AgoraVoiceAI.getInstance().sendText(data.agentUid, {
          text: moveOn ? 'Please move to the next question.' : commands[action],
          messageType: ChatMessageType.TEXT,
          priority:
            timing || action === 'Sync topic' ? ChatMessagePriority.APPEND : ChatMessagePriority.INTERRUPTED,
          responseInterruptable: true,
        });
        if (!active() || timing) return;
        if (moveOn) {
          setNotice('Moving on. No complete question was available to mark as skipped.');
          return;
        }
        if (action === 'Skip') setSkips((current) => skipTurn(current, snapshot));
        setNotice(
          action === 'Request notes'
            ? 'Requested. Retry if no draft arrives, or edit notes below.'
            : action === 'Sync topic'
              ? 'Requesting current topic and notes. Your local draft is available.'
              : action + ' requested.',
        );
      } catch {
        if (missing) missing.pending = undefined;
        if (!active()) return;
        if (timing) onIssue('transport', 'CLOCK_CUE_FAILED');
        setNotice('Could not reach the assistant. Use your transcript draft or retry.');
      }
    },
    [data, rtm, onIssue],
  );

  // Drafts are computed continuously from completed turns. Never delay stop
  // for a remote draft. Make a single proactive request with two minutes left.
  useEffect(() => {
    const phase = clockPhase(seconds);
    if (!data || ending || phase === 'expired' || phase === 'interview' || prompted.current.has(phase)) return;
    // Skip missed phases when a suspended page wakes up. Never queue an old prompt.
    prompted.current.add(phase);
    if (phase !== 'draft') {
      setNotice((previous) => previous.startsWith('Two minutes left.') ? '' : previous);
      void command(phase);
    } else if (data.deliveryKey) void command('Request notes');
    else setNotice('Two minutes left. Review the transcript draft below.');
  }, [seconds, ending, data, command]);

  useEffect(() => {
    if (!data || !rtm) return;
    const state = events.current;
    let disposed = false;
    let timer: number | undefined;
    let disconnected = false;
    let recoveredThrough = 0;
    const recover = () => {
      if (stopped.current || disposed || !data.deliveryKey || disconnected) return;
      const now = Date.now();
      if (now < retryAt.current) {
        setNotice('Messages may be missing. Use Sync topic to retry.');
        return;
      }
      retryAt.current = now + 5000;
      void command('Sync topic');
    };
    const link = ({ currentState, isResumed, unrestoredChannels }: RTMEvents.LinkStateEvent) => {
      if (['FAILED', 'SUSPENDED', 'DISCONNECTED', 'CONNECTING'].includes(currentState)) {
        if (currentState === 'FAILED') onIssue('transport', 'RTM_FAILED');
        disconnected = true;
        setOffline(true);
      } else if (currentState === 'CONNECTED' && disconnected) {
        disconnected = false;
        setOffline(false);
        // A new RTM connection may have lost this call's channel subscription.
        if (isResumed === false || unrestoredChannels?.includes(data.channel)) {
          missingSubscription.current = {};
        }
        retryAt.current = 0;
        if (data.deliveryKey) recover();
        else if (missingSubscription.current) void command('Sync topic');
      }
    };
    const receive = async (event: Parameters<typeof openEvent>[0]) => {
      const update = await openEvent(event, data.channel, data.deliveryKey, data.agentId);
      if (disposed || stopped.current || !update || state.seen.has(update.id)) return;
      const seq = update.order;
      state.seen.add(update.id);
      if (update.sequence !== undefined && seq > state.highest + 1) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          for (let i = recoveredThrough + 1; i < state.highest; i++) {
            if (!state.seen.has(String(i))) {
              recoveredThrough = state.highest;
              recover();
              break;
            }
          }
        }, 600);
      }
      if (update.sequence !== undefined) state.highest = Math.max(state.highest, seq);

      if (update.name === 'stop_interview') {
        void stop();
        return;
      }
      if (update.name === 'show_interview_progress') {
        const { topic, skipped, answer, answeredQuestion } = update.data;
        const history = messages.current;
        setSkips((current) => {
          let next = current;
          for (const q of skipped.split('\n')) if (q.trim()) next = skipTurn(next, history, q);
          if (answer && answeredQuestion) {
            const entry = next.find((s) => s.question === answeredQuestion);
            const turn = history.findLast(
              (t) => t.role === 'user' && t.text === answer && !t.streaming,
            );
            if (entry && turn && !entry.answerId)
              next = linkAnswer(next, history, entry.id, turn.id);
          }
          return next;
        });
        if (seq > state.progress && seq > state.summary) setTopic(topic);
        state.progress = Math.max(seq, state.progress);
      } else if (seq > state.summary) {
        state.summary = seq;
        setDraft(update.data);
        if (seq > state.progress) setTopic('Review');
        setNotice(
          editing.current
            ? 'New notes arrived. Your corrections have been kept.'
            : 'Draft received. Review your notes below.',
        );
      }
    };
    rtm.addEventListener('message', receive);
    rtm.addEventListener('linkState', link);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      rtm.removeEventListener('message', receive);
      rtm.removeEventListener('linkState', link);
    };
  }, [data, rtm, stop, command, onIssue]);

  const notes = { ...draftNotes(turns, skips, draft), ...edits };
  const source = Object.keys(edits).length
    ? 'Your corrections'
    : draft
      ? 'Agent selections checked against complete turns'
      : 'Local draft from completed turns';
  function onChange(field: keyof Summary, value: string) {
    editing.current = true;
    setEdits((prev) => ({ ...prev, [field]: value }));
  }
  function onLink(id: string, answerId: string) {
    setSkips((old) => linkAnswer(old, turns, id, answerId || undefined));
    if (edits.unanswered !== undefined)
      setNotice('Keep your edited list of unanswered questions up to date.');
  }
  return {
    command,
    topic,
    offline,
    notice,
    reviewProps: { notes, source, edits, turns, skips: confirmedSkips(skips, turns), onChange, onLink },
  };
}
