'use client';

import { observeRecipePreview } from '@/lib/recipe-embed';
import { InterviewReview } from './InterviewReview';
import type { StartReview, Role } from '@/lib/interview/contracts';
import { useInterview } from './useInterview';
import { type ReactNode } from 'react';
import {
  ArrowUpRight, MessagesSquare, NotebookPen, RefreshCw, RotateCcw, SkipForward, Trash2,
} from 'lucide-react';
import { EMPTY_INSPECTION, type InspectionSnapshot } from '@/lib/inspection';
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

const SESSION_LIMIT_MS = 10 * 60 * 1000;

async function stopAgent(agentId: string, stop: string) {
  const response = await fetch('/api/stop-conversation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent_id: agentId, stop }),
  });
  if (!response.ok || (await response.json()).success !== true) throw Error('Agent stop failed');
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
  const [endedByTimeout, setEndedByTimeout] = useState(false);
  const [sessionTimeRemaining, setSessionTimeRemaining] = useState(SESSION_LIMIT_MS / 1000);
  const [ending, setEnding] = useState(false);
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
    setEndedByTimeout(false);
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
      setRole(selected);
      setRtmClient(client);
      setAgoraData({
        ...data,
        owner: interview.owner,
        agentId: agent.agent_id,
        agentUid: agent.agent_uid,
        stop: agent.stop,
        deliveryKey: agent.deliveryKey,
        startedAt: Date.now(),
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
      } catch (error) {
        console.error('Error renewing token:', error);
        throw error;
      }
    },
    [agoraData],
  );

  const handleEndConversation = useCallback(
    async (intent?: 'confirm' | 'clear') => {
      if (stopInFlight.current) return;
      stopInFlight.current = true;
      setEnding(true);
      setError(null);
      try {
        if (agoraData?.agentId) await stopAgent(agoraData.agentId, agoraData.stop);
        await rtmClient?.logout().catch((err) => console.error('RTM logout error:', err));
        setRtmClient(null);
        setAgoraData(null);
        setShowConversation(false);
        setEndedByTimeout(
          agoraData?.startedAt != null && Date.now() >= agoraData.startedAt + SESSION_LIMIT_MS,
        );
        endSession();
        setFinal(intent === 'confirm');
        if (intent === 'clear') window.location.reload();
        else window.scrollTo(0, 0);
      } catch {
        setError(
          'Could not end the conversation. Your session is still open. Try ending it again.',
        );
      } finally {
        stopInFlight.current = false;
        setEnding(false);
      }
    },
    [agoraData, rtmClient, endSession],
  );

  useEffect(() => {
    if (!showConversation || agoraData?.startedAt == null) return;

    const deadline = agoraData.startedAt + SESSION_LIMIT_MS;
    let nextAttemptAt = deadline;
    const checkDeadline = () => {
      const now = Date.now();
      setSessionTimeRemaining(Math.max(0, Math.ceil((deadline - now) / 1000)));
      if (now < nextAttemptAt || stopInFlight.current) return;
      // Retry failed stops without flooding the endpoint. Wall time also
      // catches overdue sessions when a background tab becomes active again.
      nextAttemptAt = now + 5000;
      void handleEndConversation();
    };
    const timer = window.setInterval(checkDeadline, 1000);
    document.addEventListener('visibilitychange', checkDeadline);
    window.addEventListener('focus', checkDeadline);
    checkDeadline();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
      window.removeEventListener('focus', checkDeadline);
    };
  }, [showConversation, agoraData, handleEndConversation]);

  const { command, topic, offline, notice, reviewProps } = useInterview(
    agoraData,
    rtmClient,
    ui.inspection.messages,
    sessionTimeRemaining,
    ending,
    handleEndConversation,
  );
  useEffect(() => {
    if (!agoraData) return;
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    const leave = () => {
      if (!stopInFlight.current)
        navigator.sendBeacon(
          '/api/stop-conversation',
          JSON.stringify({ agent_id: agoraData.agentId, stop: agoraData.stop }),
        );
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
    };
  }, [agoraData]);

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
        <button onClick={() => void command('Skip')}>
          <SkipForward size={14} /> Skip
        </button>
        <button onClick={() => void command('Repeat')}>
          <RotateCcw size={14} /> Repeat
        </button>
        {agoraData?.deliveryKey && (
          <>
            <button onClick={() => void command('Sync topic')}>
              <RefreshCw size={14} /> Sync topic
            </button>
            <button onClick={() => void command('Request notes')}>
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
      <small role="status">
        {offline ? 'Reconnecting. Your transcript draft stays available.' : notice}
      </small>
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
      endedByTimeout={endedByTimeout}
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
  const [inspection, setInspection] = useState<InspectionSnapshot>(EMPTY_INSPECTION);
  const [outcome, setOutcome] = useState('');
  const start = useCallback(() => {
    setActivity({ state: 'connecting', micEnabled: false });
    setInspection({ ...EMPTY_INSPECTION, lifecycle: 'starting', startedAt: Date.now() });
    setOutcome('');
  }, []);
  const end = useCallback(() => {
    setActivity({ state: 'ended', micEnabled: false });
    setInspection((previous) => ({
      ...previous,
      lifecycle: 'ended',
      endedAt: Date.now(),
      agentState: 'ended',
      microphoneState: null,
      transport: 'DISCONNECTED',
    }));
  }, []);
  return { activity, setActivity, inspection, setInspection, outcome, setOutcome, start, end };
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
    <div ref={active ? undefined : observeRecipePreview} className="demo-shell">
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
                {endedByTimeout && (
                  <p className="demo-note" role="status">
                    Your 10-minute session has ended. Start again to continue.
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
