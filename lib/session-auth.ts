import crypto from 'node:crypto';

export const CANDIDATE_COOKIE = 'screening-workspace';
const ephemeralSecret = crypto.randomBytes(32).toString('hex');

export interface DemoSessionClaims {
  role: 'candidate';
  candidateId: string;
  requesterId: string;
  channelName: string;
  iat: number;
  exp: number;
}

function getSigningSecret(overrideSecret?: string): string {
  const secret =
    overrideSecret ||
    process.env.DEMO_SESSION_SECRET ||
    process.env.NEXT_AGORA_APP_CERTIFICATE ||
    ephemeralSecret;
  return secret;
}

export function getRecruiterAccessToken(): string {
  return process.env.DEMO_RECRUITER_ACCESS_TOKEN?.trim() || '';
}

function constantTimeEquals(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function verifyRecruiterAccessToken(token: string | null | undefined): boolean {
  if (!token?.trim() || !getRecruiterAccessToken()) return false;
  return constantTimeEquals(token.trim(), getRecruiterAccessToken());
}

/**
 * Mints an HMAC-SHA256 signed session token binding a candidate identity to
 * tool and workspace calls so the LLM or caller cannot spoof another candidate.
 */
export function signDemoSession(
  claims: Omit<DemoSessionClaims, 'iat' | 'exp'>,
  ttlSeconds = 3600,
  overrideSecret?: string,
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullClaims: DemoSessionClaims = {
    ...claims,
    iat: now,
    exp: now + ttlSeconds,
  };
  const payload = Buffer.from(JSON.stringify(fullClaims), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret(overrideSecret))
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

/**
 * Verifies an HMAC-SHA256 signed candidate session token and checks expiry.
 */
export function verifyDemoSession(
  token: string | null | undefined,
  overrideSecret?: string,
): DemoSessionClaims | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, signatureB64] = parts;
  if (!payloadB64 || !signatureB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret(overrideSecret))
    .update(payloadB64)
    .digest('base64url');

  if (!constantTimeEquals(signatureB64, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as Partial<DemoSessionClaims>;
    const now = Math.floor(Date.now() / 1000);
    if (
      parsed.role !== 'candidate' ||
      typeof parsed.candidateId !== 'string' ||
      parsed.candidateId.length === 0 ||
      typeof parsed.requesterId !== 'string' ||
      typeof parsed.channelName !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= now
    ) {
      return null;
    }
    return parsed as DemoSessionClaims;
  } catch {
    return null;
  }
}

export function extractRecruiterTokenFromHeaders(headers: Headers): string | null {
  const explicit = headers.get('x-recruiter-token');
  if (explicit && explicit.trim().length > 0) {
    return explicit.trim();
  }
  const auth = headers.get('authorization');
  if (auth && auth.toLowerCase().startsWith('bearer ')) {
    const bearer = auth.slice(7).trim();
    return bearer.length > 0 ? bearer : null;
  }
  return null;
}
