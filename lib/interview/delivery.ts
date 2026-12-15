import { events, publisher, type Tool } from './contracts';

const bytes = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
export async function openEvent(
  event: { publisher: string; channelName: string; message: string | Uint8Array },
  channel: string,
  key: string,
  agentId?: string,
) {
  if (!key || event.publisher !== publisher || event.channelName !== channel) return;
  try {
    const { interview } = JSON.parse(
      typeof event.message === 'string' ? event.message : new TextDecoder().decode(event.message),
    );
    if (typeof interview !== 'string' || interview.length > 32000) return;
    const sealed = bytes(interview);
    const secret = await crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['decrypt']);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: sealed.slice(0, 12) },
      secret,
      sealed.slice(12),
    );
    const { name, data, at, sequence, operation, agent } = JSON.parse(
      new TextDecoder().decode(plain),
    ) as {
      name: Tool;
      data: unknown;
      at: number;
      sequence?: number;
      operation?: string;
      agent?: string;
    };
    if (!Object.hasOwn(events, name) || !Number.isSafeInteger(at)) return;
    const remote = operation !== undefined;
    if (remote) {
      if (
        typeof operation !== 'string' ||
        !/^[0-9a-f]{64}$/.test(operation) ||
        !agentId ||
        agent !== agentId ||
        sequence !== undefined
      )
        return;
    } else if (
      typeof sequence !== 'number' ||
      !Number.isSafeInteger(sequence) ||
      sequence < 1 ||
      sequence > 10000
    )
      return;
    const metadata = {
      at,
      id: operation ?? String(sequence),
      order: remote ? at : sequence!,
      sequence,
    };
    if (name === 'show_interview_progress')
      return { ...metadata, name, data: events[name].parse(data) };
    if (name === 'present_interview_summary')
      return { ...metadata, name, data: events[name].parse(data) };
    return { ...metadata, name, data: events[name].parse(data) };
  } catch {
    return;
  }
}
