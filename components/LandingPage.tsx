'use client';

import { InterviewReview } from './InterviewReview';
import type { StartReview, Role } from '@/lib/interview/contracts';
import { useInterview } from './useInterview';
import { type ReactNode } from 'react';
import {
  ArrowUpRight, MessagesSquare, NotebookPen, RefreshCw, RotateCcw, SkipForward, Trash2,
} from 'lucide-react';
import { clientDeadline, secondsLeft, SESSION_LIMIT_MS, StopGate, type EndReason } from '@/lib/interview/timing';
import { EMPTY_INSPECTION, appendInspectionEvent, type InspectionEvent, type InspectionSnapshot } from '@/lib/inspection';
import type { AgentSignalSnapshot } from '@/lib/agent-signal';
import { FeedbackDrawer, PostCallFeedback } from './DemoFeedback';
import { ScenarioIdentity } from './ScenarioIdentity';
import { Dialog } from './ui/dialog';
import { ScenarioFaq } from './ScenarioFaq';
import { ConversationWorkspace } from './ConversationWorkspace';
import { QuickstartPreCallCard } from './QuickstartPreCallCard';
import { ScenarioInspector } from './ScenarioInspector';
import { DeveloperGuide } from './DeveloperGuide';
import { ConversationPanel } from './agent-ui/conversation-panel';
import { Button } from './ui/button';

import { useState, useRef, Suspense, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { isAgentUid } from '@/lib/agora';
import { getScenarioPresentation } from '@/lib/presentation';
import type { RTMClient } from 'agora-rtm';
import type {
  AgoraTokenData,
  ClientStartRequest,
  AgentResponse,
  AgoraRenewalTokens,
} from '../types/conversation';
import { ErrorBoundary } from './ErrorBoundary';
import { LoadingSkeleton } from './LoadingSkeleton';

// Dynamically import the ConversationComponent with ssr disabled
const ConversationComponent = dynamic(() => import('./ConversationComponent'), {
  ssr: false,
});

// Dynamically import AgoraRTCProvider (browser-only).
// The AgoraVoiceAI toolkit is initialized inside ConversationComponent after
// the RTC join succeeds, so this wrapper only needs to provide the RTC client.
const AgoraProvider = dynamic(
  async () => {
    const { AgoraRTCProvider, default: AgoraRTC } = await import('agora-rtc-react');
    return {
      default: function AgoraProviders({ children }: { children: React.ReactNode }) {
        // useRef persists across StrictMode's simulated unmount/remount, so only
        // one RTC client is ever created per session (useMemo creates two in StrictMode).
        const clientRef = useRef<ReturnType<typeof AgoraRTC.createClient> | null>(null);
        if (!clientRef.current) {
          clientRef.current = AgoraRTC.createClient({
            mode: 'rtc',
            codec: 'vp8',
          });
        }
        return <AgoraRTCProvider client={clientRef.current}>{children}</AgoraRTCProvider>;
      },
    };
  },
  { ssr: false },
);

async function stopAgent(agentId: string, stop: string) {
  const response = await fetch('/api/stop-conversation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent_id: agentId, stop }),
    signal: AbortSignal.timeout(10000),
    keepalive: true,
  });
  if (!response.ok) return { success: false, code: 'HTTP_' + response.status };
  const body = await response.json();
  if (body.success !== true) return { success: false, code: 'rejected' };
  const code = body.state === 'already-stopping' || body.state === 'already-stopped'
    ? body.state : 'success';
  return { success: true, code };
}

export default function LandingPage() {
  const [showConversation, setShowConversation] = useState(false);
  const ui = useScenarioUi();
  const [buildOpen, setBuildOpen] = useState(false);
  const buildTrigger = useRef<HTMLButtonElement>(null);

  const openBuild: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    buildTrigger.current = event.currentTarget;
    setBuildOpen(true);
  };

  const restoreBuildFocus = (event: Event) => {
    if (buildTrigger.current?.isConnected) {
      event.preventDefault();
      buildTrigger.current.focus();
    }
  };
  const endSession = ui.end;
  const { record, onIssue } = ui;
  const [sessionTimeRemaining, setSessionTimeRemaining] = useState(SESSION_LIMIT_MS / 1000);
  const [ending, setEnding] = useState(false);
  const stop = useRef(new StopGate());
  const stopInFlight = useRef(false);

  // Preload heavy modules on mount so they're already cached when the user
  // clicks "Try it Now" — eliminates the ~1.8s dynamic-import delay.
  useEffect(() => {
    import('agora-rtc-react').catch(() => {});
    import('agora-rtm').catch(() => {});
  }, []);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agoraData, setAgoraData] = useState<AgoraTokenData | null>(null);
  const [rtmClient, setRtmClient] = useState<RTMClient | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [final, setFinal] = useState(false);

  const handleStartConversation = async (interview: StartReview, selected: Role) => {
    if (isLoading || showConversation) return;
    stop.current = new StopGate();
    setSessionTimeRemaining(SESSION_LIMIT_MS / 1000);
    setIsLoading(true);
    ui.start();
    setError(null);
    let client: RTMClient | undefined;
    let failure = 'Could not connect. Check Agora configuration and try again.';
    try {
      const token = await fetch('/api/generate-agora-token', {
        headers: { 'x-interview-owner': interview.owner },
      });
      const data = await token.json();
      if (!token.ok) throw Error();
      const approval = await interview.approve(data.connection).catch(() => {
        failure = 'Review expired. Check your details and consent again.';
        throw Error();
      });
      const { default: AgoraRTM } = await import('agora-rtm');
      client = new AgoraRTM.RTM(process.env.NEXT_PUBLIC_AGORA_APP_ID!, data.uid);
      await client.login({ token: data.token });
      await client.subscribe(data.channel);
      const request: ClientStartRequest = {
        owner: interview.owner,
        consent: interview.consent,
        job: interview.job,
        approval,
        connection: data.connection,
        requester_id: data.uid,
        channel_name: data.channel,
      };
      const requestedAt = Date.now();
      const response = await fetch('/api/invite-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        failure = (await response.json()).error || failure;
        throw Error();
      }
      const agent: AgentResponse = await response.json();
      if (!isAgentUid(agent.agent_uid) || agent.agent_uid === data.uid) {
        if (agent.agent_id && agent.stop) await stopAgent(agent.agent_id, agent.stop);
        throw Error('Invalid agent UID');
      }
      const deadlineAt = clientDeadline(agent, requestedAt, Date.now());
      setSessionTimeRemaining(secondsLeft(deadlineAt, Date.now()));
      setRole(selected);
      setRtmClient(client);
      setAgoraData({
        ...data,
        owner: interview.owner,
        agentId: agent.agent_id,
        agentUid: agent.agent_uid,
        stop: agent.stop,
        deliveryKey: agent.deliveryKey,
        startedAt: deadlineAt - SESSION_LIMIT_MS,
        deadlineAt,
      });
      setShowConversation(true);
      window.scrollTo(0, 0);
    } catch {
      await client?.logout().catch(() => {});
      setError(failure);
    } finally {
      setIsLoading(false);
    }
  };

  const handleTokenWillExpire = useCallback(
    async (uid: string): Promise<AgoraRenewalTokens> => {
      try {
        const channel = agoraData?.channel;
        if (!channel) {
          throw new Error('Missing channel for token renewal');
        }

        // RTC and RTM tokens are renewed independently:
        //   - RTC uses the browser client's assigned UID (passed in from ConversationComponent).
        //   - RTM uses the same UID that was used during RTM login (agoraData.uid).
        // Both are fetched in parallel to stay within the token-expiry grace-period window.
        const options = {
          headers: { 'x-interview-owner': agoraData.owner, 'x-connection': agoraData.connection },
        };
        const [rtcResponse, rtmResponse] = await Promise.all([
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${uid}`, options),
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${agoraData.uid}`, options),
        ]);
        const [rtcData, rtmData] = await Promise.all([rtcResponse.json(), rtmResponse.json()]);

        if (!rtcResponse.ok || !rtmResponse.ok) {
          throw new Error('Failed to generate renewal tokens');
        }

        return {
          rtcToken: rtcData.token,
          rtmToken: rtmData.token,
        };
      } catch {
        throw Error('Token renewal failed');
      }
    },
    [agoraData],
  );

  const handleEndConversation = useCallback(
    async (intent?: 'confirm' | 'clear', trigger: EndReason = 'manual') => {
      if (!agoraData?.agentId) return;
      const gate = stop.current;
      const now = Date.now();
      const reason = gate.begin(now >= agoraData.deadlineAt ? 'deadline' : trigger, now, stopInFlight.current);
      if (!reason) return;
      stopInFlight.current = true;
      setEnding(true);
      setError(null);
      const result = await stopAgent(agoraData.agentId, agoraData.stop).catch((failure) => ({
        success: false,
        code: failure instanceof DOMException && failure.name === 'TimeoutError' ? 'timeout' : 'network',
      }));
      gate.finish(result.success, Date.now());
      stopInFlight.current = false;
      record(result.success ? 'state' : 'error', 'Stop ' + reason, result.code);
      setEnding(false);
      if (!result.success) {
        setError('Could not end the conversation. Your session is still open. Try ending it again.');
        return;
      }
      // Logout is best-effort. Never retry a successful stop because cleanup failed.
      void rtmClient?.logout().catch(() => onIssue('transport', 'RTM_LOGOUT_FAILED'));
      setRtmClient(null);
      setAgoraData(null);
      setShowConversation(false);
      endSession(reason);
      setFinal(intent === 'confirm');
      if (intent === 'clear' && reason === 'manual') window.location.reload();
      else window.scrollTo(0, 0);
    },
    [agoraData, rtmClient, endSession, record, onIssue],
  );
  const onExit = useCallback((reason: EndReason) => {
    void handleEndConversation(undefined, reason);
  }, [handleEndConversation]);

  useEffect(() => {
    if (!showConversation || !agoraData) return;
    const deadline = agoraData.deadlineAt;
    let timer: number;
    const checkDeadline = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const seconds = secondsLeft(deadline, now);
      setSessionTimeRemaining((previous) => Math.min(previous, seconds));
      const reason = stop.current.automatic(now, deadline);
      if (reason) onExit(reason);
      // Align ticks with the actual deadline, including after a background pause.
      const delay = seconds ? deadline - now - (seconds - 1) * 1000 : 1000;
      timer = window.setTimeout(checkDeadline, delay);
    };
    document.addEventListener('visibilitychange', checkDeadline);
    window.addEventListener('focus', checkDeadline);
    window.addEventListener('pageshow', checkDeadline);
    checkDeadline();
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
      window.removeEventListener('focus', checkDeadline);
      window.removeEventListener('pageshow', checkDeadline);
    };
  }, [showConversation, agoraData, onExit]);

  const { command, topic, offline, notice, reviewProps } = useInterview(
    agoraData,
    rtmClient,
    ui.inspection.messages,
    sessionTimeRemaining,
    ending,
    handleEndConversation,
    onIssue,
  );
  useEffect(() => {
    if (!agoraData) return;
    const leave = (event: PageTransitionEvent) => {
      // A cached page can resume. Preserve notes and reuse the guarded stop
      // instead of reloading it and losing the only copy of the draft.
      if (event.persisted) onExit('pagehide');
      else if (!stopInFlight.current && !stop.current.done)
        navigator.sendBeacon(
          '/api/stop-conversation',
          JSON.stringify({ agent_id: agoraData.agentId, stop: agoraData.stop }),
        );
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [agoraData, onExit]);

  const clear = () => window.location.reload();
  const review = role && (
    <InterviewReview
      role={role}
      {...reviewProps}
      ended={!showConversation}
      final={final}
      ending={ending}
      failure={error}
      onConfirm={() => {
        if (showConversation) void handleEndConversation('confirm');
        else setFinal(true);
      }}
    />
  );
  const closing = sessionTimeRemaining <= 30 || ending;
  const progress = role && (
    <div className="interview in-call">
      <div className="interview-row">
        <strong>
          {role.data.title}
          {agoraData?.deliveryKey && <span className="current-topic"> · {topic}</span>}
        </strong>
        <a href={role.data.url} target="_blank" rel="noreferrer">
          Original posting <ArrowUpRight size={14} />
        </a>
      </div>
      <div className="call-actions">
        <button disabled={closing} onClick={() => void command('Skip')}>
          <SkipForward size={14} /> Skip
        </button>
        <button disabled={closing} onClick={() => void command('Repeat')}>
          <RotateCcw size={14} /> Repeat
        </button>
        {agoraData?.deliveryKey && (
          <>
            <button disabled={closing} onClick={() => void command('Sync topic')}>
              <RefreshCw size={14} /> Sync topic
            </button>
            <button disabled={closing} onClick={() => void command('Request notes')}>
              <NotebookPen size={14} /> Request notes
            </button>
          </>
        )}
        <a href="#review">Review notes</a>
        <button className="end-clear" disabled={ending} onClick={() => void handleEndConversation('clear')}>
          <Trash2 size={14} /> End &amp; clear
        </button>
      </div>
      {!agoraData?.deliveryKey && (
        <small>Live tools unavailable. A local transcript draft is available below.</small>
      )}
      {sessionTimeRemaining <= 60 && (
        <strong role="status">
          {sessionTimeRemaining === 0
            ? 'Time is up. Your notes are available below.'
            : sessionTimeRemaining <= 30
              ? 'Wrapping up. Finish your answer and review your notes.'
              : 'Final minute. Finish your answer before the interview ends.'}
        </strong>
      )}
      <small role="status">
        {offline ? 'Reconnecting. Your transcript draft stays available.' : notice}
      </small>
      {ui.inspection.events.some((event) => event.label === 'agent_error') && (
        <small role="alert">The interviewer reported an error. See Inspector for details.</small>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
  return (
    <ScenarioShell
      ui={ui}
      active={showConversation}
      loading={isLoading}
      error={error}
      onStart={handleStartConversation}
      onClear={clear}
      review={review}
      endedByTimeout={ui.inspection.endReason === 'deadline'}
      onBuild={openBuild}
      buildOpen={buildOpen}
      onBuildOpenChange={setBuildOpen}
      onCloseBuildAutoFocus={restoreBuildFocus}
    >
      {showConversation && agoraData && rtmClient && (
        <Suspense fallback={<LoadingSkeleton />}>
          <ErrorBoundary>
            <AgoraProvider>
              <ConversationComponent
                agoraData={agoraData}
                rtmClient={rtmClient}
                onTokenWillExpire={handleTokenWillExpire}
                onEndConversation={handleEndConversation}
                onExit={onExit}
                onIssue={onIssue}
                onBuild={openBuild}
                feedback={progress}
                onActivityChange={ui.setActivity}
                onInspectionChange={ui.setInspection}
                ending={ending}
                sessionTimeRemaining={sessionTimeRemaining}
              />
            </AgoraProvider>
          </ErrorBoundary>
        </Suspense>
      )}
      {review}
    </ScenarioShell>
  );
}

function useScenarioUi() {
  const [activity, setActivity] = useState<AgentSignalSnapshot>({
    state: 'idle',
    micEnabled: false,
  });
  const [live, setInspection] = useState<InspectionSnapshot>(EMPTY_INSPECTION);
  // Child snapshots refresh continuously. Keep stop attempts and issues separately
  // so a later transcript update cannot erase them, including on the last tick.
  const [history, setHistory] = useState<InspectionEvent[]>([]);
  const record = useCallback((kind: InspectionEvent['kind'], label: string, detail: string) => {
    const time = Date.now();
    const id = [time, label, detail].join('-');
    setHistory((previous) => appendInspectionEvent(previous, { id, time, kind, label, detail }));
  }, []);
  const onIssue = useCallback((source: 'agent_error' | 'transport', code: string) => {
    record('error', source, code);
  }, [record]);
  const inspection = { ...live, events: [...live.events, ...history].sort((a, b) => a.time - b.time) };
  const [outcome, setOutcome] = useState('');
  const start = useCallback(() => {
    setActivity({ state: 'connecting', micEnabled: false });
    setInspection({ ...EMPTY_INSPECTION, lifecycle: 'starting', startedAt: Date.now() });
    setOutcome('');
    setHistory([]);
  }, []);
  const end = useCallback((endReason: EndReason) => {
    setActivity({ state: 'ended', micEnabled: false });
    setInspection((previous) => ({
      ...previous,
      lifecycle: 'ended',
      endReason,
      endedAt: Date.now(),
      agentState: 'ended',
      microphoneState: null,
      transport: 'DISCONNECTED',
    }));
  }, []);
  return { activity, setActivity, record, onIssue, inspection, setInspection, outcome, setOutcome, start, end };
}

type ScenarioUi = ReturnType<typeof useScenarioUi>;

function ScenarioShell({
  ui,
  active,
  loading,
  error,
  disabled = false,
  onStart,
  onBuild,
  buildOpen,
  onBuildOpenChange,
  onCloseBuildAutoFocus,
  children,
  onClear,
  review,
  endedByTimeout = false,
}: {
  ui: ScenarioUi;
  active: boolean;
  loading: boolean;
  error: string | null;
  disabled?: boolean;
  onStart: (request: StartReview, role: Role) => Promise<void>;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
  buildOpen: boolean;
  onBuildOpenChange: (open: boolean) => void;
  onCloseBuildAutoFocus: (event: Event) => void;
  children: ReactNode;
  onClear: () => void;
  review: ReactNode;
  endedByTimeout?: boolean;
}) {
  const scenario = getScenarioPresentation();
  const [feedbackPlacement, setFeedbackPlacement] = useState<'pre_call' | 'header' | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const activity: AgentSignalSnapshot =
    !active && error
      ? { state: 'error', micEnabled: false }
      : loading
        ? { state: 'connecting', micEnabled: false }
        : ui.activity;
  const inspection: InspectionSnapshot =
    !active && error
      ? {
          ...ui.inspection,
          lifecycle: 'error',
          agentState: 'error',
          events: [
            ...ui.inspection.events,
            {
              id: 'session-error',
              time: ui.inspection.startedAt ?? 0,
              kind: 'error',
              label: 'Session needs attention',
              detail: error,
            },
          ],
        }
      : ui.inspection;
  return (
    <div className="demo-shell">
      <Dialog>
        <ScenarioIdentity
          scenario={scenario}
          onInspect={() => setInspectorOpen(true)}
          onFeedback={() => setFeedbackPlacement('header')}
        />
        <ScenarioFaq />
      </Dialog>
      <Dialog
        open={feedbackPlacement !== null}
        onOpenChange={(open) => {
          if (!open) setFeedbackPlacement(null);
        }}
      >
        {feedbackPlacement ? (
          <FeedbackDrawer
            placement={feedbackPlacement}
            hadSession={active || inspection.lifecycle === 'ended'}
          />
        ) : null}
      </Dialog>
      <ConversationWorkspace scenario={scenario} activity={activity} inspection={inspection}>
        {active ? (
          children
        ) : inspection.lifecycle === 'ended' ? (
          <section className="demo-session demo-session-ended">
            <div className="demo-session-heading">
              <div>
                <h2>Session ended.</h2>
                {inspection.events.some((event) => event.kind === 'error') && (
                  <p className="demo-note">Session issues were recorded. Open Inspector for details.</p>
                )}
                {endedByTimeout && (
                  <p className="demo-note" role="status">
                    Your 10-minute session has ended. Review and download your notes before starting again.
                  </p>
                )}
              </div>
            </div>
            <div className="ended-review">
              <section className="interview-card ended-transcript" aria-labelledby="transcript-title">
                <h3 id="transcript-title">
                  <MessagesSquare size={18} aria-hidden="true" />
                  Transcript
                  <small>
                    {inspection.messages.length} {inspection.messages.length === 1 ? 'message' : 'messages'}
                  </small>
                </h3>
                {inspection.messages.length ? (
                  <ConversationPanel
                    id="last-session-transcript"
                    name={scenario.name}
                    messages={inspection.messages}
                    pending={false}
                    voiceState="ended"
                    className="demo-conversation"
                  />
                ) : (
                  <p>No transcript was captured for this session.</p>
                )}
              </section>
              {review}
            </div>
            <div className="demo-ended-actions">
              <Button variant="outline" disabled={disabled || loading} onClick={onClear}>
                Start again
              </Button>
              <Button data-recipe-build="" onClick={onBuild}>Build Now</Button>
              <Button variant="outline" onClick={onClear}>
                Clear all
              </Button>
            </div>
            <PostCallFeedback />
          </section>
        ) : (
          <QuickstartPreCallCard
            scenario={scenario}
            isLoading={loading}
            onClear={onClear}
            error={error}
            onStart={onStart}
            onBuild={onBuild}
            onRequestUseCase={() => setFeedbackPlacement('pre_call')}
          />
        )}
      </ConversationWorkspace>
      <ScenarioInspector
        scenario={scenario}
        snapshot={inspection}
        outcome={ui.outcome}
        onOutcomeChange={ui.setOutcome}
        open={inspectorOpen}
        onOpenChange={setInspectorOpen}
      />
      <DeveloperGuide
        scenario={scenario}
        open={buildOpen}
        onOpenChange={onBuildOpenChange}
        onCloseAutoFocus={onCloseBuildAutoFocus}
      />
    </div>
  );
}
