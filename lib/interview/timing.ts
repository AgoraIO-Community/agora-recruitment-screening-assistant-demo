export const SESSION_LIMIT_MS = 10 * 60_000;
export type EndReason = 'manual' | 'deadline' | 'idle' | 'agent_error' | 'transport' | 'pagehide';

export const cues = {
  minute: 'Interview clock: final minute. Briefly remind me of the time and let me finish my answer.',
  closing: 'Interview clock: final 30 seconds. No more questions. Let me finish, then close briefly.',
};

// Map the server budget to the browser clock. Clamp a skewed local clock to
// the invite round trip. Never give a fresh ten minutes after a slow start.
export function clientDeadline(
  timing: { deadlineAt: number; serverNow: number },
  requestedAt: number,
  receivedAt: number,
) {
  // Older invite responses have no timing metadata. Fail closed on invalid
  // numbers instead of scheduling a NaN timer and leaving voice open.
  if (!Number.isFinite(timing.deadlineAt) || !Number.isFinite(timing.serverNow))
    return requestedAt + SESSION_LIMIT_MS;
  const remaining = Math.max(0, Math.min(SESSION_LIMIT_MS, timing.deadlineAt - timing.serverNow));
  const latest = receivedAt + remaining;
  return Math.min(latest, Math.max(requestedAt + SESSION_LIMIT_MS - 1000, timing.deadlineAt));
}

export function secondsLeft(deadline: number, now: number) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function clockPhase(seconds: number) {
  if (seconds <= 0) return 'expired';
  if (seconds <= 30) return 'closing';
  if (seconds <= 60) return 'minute';
  if (seconds <= 120) return 'draft';
  return 'interview';
}

// Normal SDK idle is not evidence of an idle timeout. A bare error state
// remains an independent observation unless the provider signals an exit.
export function agentExit(state: string, reason?: string): EndReason | undefined {
  const code = typeof reason === 'string' ? reason.toLowerCase() : '';
  if (code === 'idle_timeout' || code === 'channel_idle_timeout') return 'idle';
  if (['failed', 'stopped', 'ended'].includes(state) && code === 'agent_error') return 'agent_error';
  if (code === 'token_expired' || code === 'connection_lost') return 'transport';
}

export function diagnosticCode(code: unknown) {
  if (typeof code === 'number' && Number.isSafeInteger(code) && Math.abs(code) < 10_000_000) return String(code);
  if (typeof code === 'string' && (/^-?\d{1,7}$/.test(code) || [
    'TOKEN_RENEWAL_FAILED', 'MICROPHONE_UNAVAILABLE', 'MIC_TOGGLE_FAILED', 'TOOLKIT_INIT_FAILED',
    'AGENT_START_FAILED', 'VP_REGISTER_FAIL', 'VP_REGISTER_DUPLICATE',
    'IDLE_TIMEOUT', 'CHANNEL_IDLE_TIMEOUT', 'TOKEN_EXPIRED', 'CONNECTION_LOST', 'AGENT_ERROR',
  ].includes(code.toUpperCase()))) return code.toUpperCase();
  return 'unknown';
}

// One gate for button, signed tool, terminal events, visibility and timer.
// The caller shares its in-flight request flag with the unload beacon.
// Capture the trigger before awaiting the network, including across retries.
export class StopGate {
  done = false;
  private retryAt = 0;
  private pending?: EndReason;

  begin(reason: EndReason, now: number, inFlight: boolean) {
    if (inFlight || this.done || (reason !== 'manual' && now < this.retryAt)) return;
    if (reason !== 'manual') this.pending ??= reason;
    return this.pending ?? reason;
  }

  finish(success: boolean, now: number) {
    this.done = success;
    this.retryAt = now + 5000;
  }

  automatic(now: number, deadline: number) {
    return this.pending ?? (now >= deadline ? 'deadline' : undefined);
  }
}
