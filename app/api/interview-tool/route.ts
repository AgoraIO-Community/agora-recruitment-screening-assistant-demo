import { isAgentUid } from '@/lib/agora';
import { cloudDelivery } from '@/lib/interview/cloud-session';
import { serverless } from '@/lib/interview/runtime';
import { beginDelivery } from '@/lib/interview/session';
import { createCipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { events, publisher } from '@/lib/interview/contracts';
import { readJson, reply, verify } from '@/lib/interview/security';

const scope = z.strictObject({
  session: z.string().uuid(),
  channel: z.string().min(1).max(64),
  agentUid: z.string().refine(isAgentUid),
  deliveryKey: z.string().length(44),
  name: z.enum(['show_interview_progress', 'present_interview_summary', 'stop_interview']),
});

export async function POST(request: Request) {
  let delivery:
    | ReturnType<typeof beginDelivery>
    | Awaited<ReturnType<typeof cloudDelivery>>
    | undefined;
  let accepted = false;
  let phase = 'authentication';
  let checkedName: keyof typeof events | undefined;
  let providerStatus: number | undefined;
  try {
    const auth = request.headers.get('authorization');
    if (!auth?.startsWith('Bearer ')) throw Error();
    const { name, channel, agentUid, deliveryKey, session } = verify(auth.slice(7), 'tool', scope);
    checkedName = name;
    phase = 'arguments';
    const data = events[name].parse(await readJson(request, 12000));
    const {
      NEXT_PUBLIC_AGORA_APP_ID: app,
      AGORA_CUSTOMER_ID: id,
      AGORA_CUSTOMER_SECRET: secret,
    } = process.env;
    if (!app || !id || !secret) throw Error();
    // The channel, tool and per-call encryption key come only from the signed capability.
    phase = 'operation';
    const operation = z
      .string()
      .min(1)
      .max(256)
      .regex(/^[a-zA-Z0-9_.:-]+$/)
      .parse(request.headers.get('x-tool-call'));
    phase = 'lifecycle';
    if (serverless()) {
      try {
        delivery = await cloudDelivery(session, channel, agentUid, name + ':' + operation);
      } catch {
        return reply({ status: 'state_unavailable', submitted: false }, 503);
      }
      if (!delivery) return reply({ status: 'inactive', submitted: false }, 403);
      // Recheck expiry after the external state lookup.
      verify(auth.slice(7), 'tool', scope);
    } else {
      delivery = beginDelivery(session, channel, name + ':' + operation);
      if (!delivery) return reply({ status: 'duplicate', submitted: false });
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(deliveryKey, 'base64'), iv);
    const body = cipher.update(JSON.stringify({ name, data, ...delivery.envelope }));
    const sealed = Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()]).toString(
      'base64',
    );
    phase = 'publish';
    const result = await fetch(
      'https://api.agora.io/dev/v2/project/' +
        app +
        '/rtm/users/' +
        publisher +
        '/channel_messages',
      {
        method: 'POST',
        redirect: 'error',
        signal: delivery.signal,
        headers: {
          Authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64'),
          'Content-Type': 'application/json;charset=utf-8',
        },
        body: JSON.stringify({
          channel_name: channel,
          enable_historical_messaging: false,
          payload: JSON.stringify({ interview: sealed }),
        }),
      },
    );
    providerStatus = result.status;
    accepted =
      result.status === 200 &&
      (await result.json()).code === 'message_sent' &&
      !delivery.signal.aborted;
    if (accepted)
      return reply({ status: 'accepted_by_rtm', browserReceipt: 'unknown', submitted: false });
    return reply({ status: 'delivery_failed', submitted: false }, 502);
  } catch {
    return reply({ status: 'invalid_or_undelivered', submitted: false }, 400);
  } finally {
    delivery?.finish(accepted);
    if (checkedName && process.env.INTERVIEW_TOOL_ORIGIN === 'vercel-preview' && process.env.VERCEL_ENV === 'preview') {
      console.info('Interview tool', checkedName, phase, providerStatus ?? 'none', accepted ? 'accepted' : 'undelivered');
    }
  }
}
