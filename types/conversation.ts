import type { Interview } from '@/lib/interview/contracts';
import type { ReactNode } from 'react';
import type { AgentSignalSnapshot } from '@/lib/agent-signal';
import type { InspectionSnapshot } from '@/lib/inspection';
import type { RTMClient } from 'agora-rtm';

export interface AgoraTokenData {
  token: string;
  uid: string;
  channel: string;
  agentId?: string;
  agentUid: string;
  stop: string;
  connection: string;
  owner: string;
  deliveryKey: string;
  startedAt: number;
  deadlineAt: number;
}

export interface ClientStartRequest extends Interview {
  connection: string;
  requester_id: string;
  channel_name: string;
}

export interface StopConversationRequest {
  stop: string;
  agent_id: string;
}

export interface AgentResponse {
  agent_uid: string;
  stop: string;
  deliveryKey: string;
  agent_id: string;
  deadlineAt: number;
  serverNow: number;
  create_ts: number;
  state: string;
}

export interface AgoraRenewalTokens {
  rtcToken: string;
  rtmToken: string;
}

export interface ConversationComponentProps {
  ending?: boolean;
  sessionTimeRemaining?: number;
  agoraData: AgoraTokenData;
  rtmClient: RTMClient;
  onTokenWillExpire: (uid: string) => Promise<AgoraRenewalTokens>;
  onEndConversation: () => void | Promise<void>;
  onExit: (reason: import('@/lib/interview/timing').EndReason) => void;
  onIssue: (source: 'agent_error' | 'transport', code: string) => void;
  onBuild: import('react').MouseEventHandler<HTMLButtonElement>;
  startupError?: string;
  feedback?: ReactNode;
  onActivityChange?: (snapshot: AgentSignalSnapshot) => void;
  onInspectionChange?: (snapshot: InspectionSnapshot) => void;
}
