import { serverless } from './runtime';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { lifetime } from './contracts';

export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export const ownerSchema = z.string().uuid();
export const selectionSchema = z.strictObject({
  id: z.string().uuid(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});

// Process-only fallback allows local preview without configuring an Agora project.
const runtime = globalThis as typeof globalThis & { interviewSecret?: Buffer };
function mac(text: string) {
  if (
    serverless() &&
    !process.env.INTERVIEW_SIGNING_SECRET &&
    !process.env.NEXT_AGORA_APP_CERTIFICATE
  ) {
    throw Error('Missing shared signing configuration');
  }
  const key =
    process.env.INTERVIEW_SIGNING_SECRET ||
    process.env.NEXT_AGORA_APP_CERTIFICATE ||
    (runtime.interviewSecret ??= randomBytes(32));
  return createHmac('sha256', key)
    .update('interview-v1:' + text)
    .digest();
}

export function sign(purpose: string, data: object, ttl = lifetime) {
  const body = Buffer.from(JSON.stringify({ purpose, data, exp: Date.now() + ttl })).toString(
    'base64url',
  );
  return body + '.' + mac(body).toString('base64url');
}

export function verify<T>(value: string, purpose: string, schema: z.ZodType<T>): T {
  if (typeof value !== 'string' || value.length > 20000 || !/^[\w-]+\.[\w-]{43}$/.test(value))
    throw Error();
  const [body, sig] = value.split('.');
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(mac(body).toString('base64url'))))
    throw Error();
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (payload.purpose !== purpose || !(payload.exp > Date.now())) throw Error();
  return schema.parse(payload.data);
}

export const connectionSchema = z.strictObject({
  channel: z.string().min(1).max(64),
  uid: z.string().regex(/^\d+$/),
  owner: z.string().length(64),
});

export async function boundedBytes(request: Request | Response, limit: number) {
  if (Number(request.headers.get('content-length')) > limit || !request.body) throw Error();
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  const timeout = setTimeout(() => {
    size = limit + 1;
    void reader.cancel().catch(() => {});
  }, 12000);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (size > limit) throw Error();
      if (done) return Buffer.concat(parts, size);
      size += value.length;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw Error();
      }
      parts.push(value);
    }
  } finally {
    clearTimeout(timeout);
  }
}

export async function readJson(request: Request, limit = 32768): Promise<unknown> {
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(await boundedBytes(request, limit)),
  );
}

export const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
