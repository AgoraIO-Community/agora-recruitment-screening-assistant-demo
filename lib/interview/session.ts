import { randomUUID } from 'node:crypto';
import { digest, sign } from './security';

// One Node process owns a call. Keep only authorization metadata and counters.
// Fail closed on a cold or different instance. Never store answers or profiles.
type Session = {
  channel: string;
  expires: number;
  state: 'starting' | 'active' | 'stopping' | 'closed';
  agent?: string;
  sequence: number;
  seen: Set<string>;
  inFlight: Set<AbortController>;
};
const runtime = globalThis as typeof globalThis & { interviewSessions?: Map<string, Session> };
const sessions = (runtime.interviewSessions ??= new Map<string, Session>());

function removeExpired() {
  const now = Date.now();
  for (const [id, call] of sessions) if (call.expires <= now) sessions.delete(id);
}

export function reserve(channel: string) {
  removeExpired();
  if (sessions.size >= 2048 || [...sessions.values()].some((call) => call.channel === channel))
    throw Error();
  const id = randomUUID();
  const call: Session = {
    channel,
    state: 'starting',
    sequence: 0,
    seen: new Set(),
    inFlight: new Set(),
    expires: Date.now() + 16 * 60_000,
  };
  sessions.set(id, call);
  const cleanup = setTimeout(() => sessions.delete(id), 16 * 60_000);
  cleanup.unref();
  return {
    id,
    activate(agent: string) {
      if (!agent || call.state !== 'starting' || sessions.get(id) !== call) throw Error();
      call.agent = digest(agent);
      call.state = 'active';
      return sign('stop', { agent_id: agent, id }, 3600000);
    },
    cancel() {
      clearTimeout(cleanup);
      sessions.delete(id);
    },
  };
}

export function beginStop(id: string, agent: string) {
  const call = sessions.get(id);
  if (call && call.agent !== digest(agent)) throw Error();
  if (call?.state === 'closed') return null;
  if (call) {
    if (call.state !== 'active') throw Error();
    call.state = 'stopping';
    for (const controller of call.inFlight) controller.abort();
  }
  // A valid stop proof remains usable for cleanup after a process restart.
  return (success: boolean) => {
    if (!call) return;
    call.state = success ? 'closed' : 'active';
    if (success) {
      call.seen.clear();
      call.inFlight.clear();
    }
  };
}

export function beginDelivery(id: string, channel: string, operation: string) {
  const call = sessions.get(id);
  if (!call || call.channel !== channel || call.state !== 'active' || call.expires <= Date.now())
    throw Error();
  if (call.seen.size >= 256 || call.inFlight.size >= 8) throw Error();
  const key = digest(operation);
  if (call.seen.has(key)) return null;
  const controller = new AbortController();
  call.seen.add(key);
  call.inFlight.add(controller);
  return {
    envelope: { sequence: ++call.sequence, at: Date.now() },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    finish(success: boolean) {
      call.inFlight.delete(controller);
      if (!success) call.seen.delete(key);
    },
  };
}
