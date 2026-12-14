import { randomBytes, randomInt } from 'node:crypto';
import {
  connectionSchema,
  digest,
  ownerSchema,
  sign,
  verify,
  reply,
} from '@/lib/interview/security';
import { channelCode } from '@/lib/cli-channel-code.mjs';
import { readFile } from 'node:fs/promises';
import { NextRequest, NextResponse } from 'next/server';
import { RtcTokenBuilder, RtcRole } from 'agora-token';
import { TOKEN_LIFETIME_SECONDS } from '@/lib/agora';

async function generateChannelName(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const recorded = await readFile('.agora-demo-install-time', 'utf8').catch(() => '');
  const installedAt = recorded.trim();
  const timestampSeconds =
    /^[1-9]\d{9}$/.test(installedAt) && Number(installedAt) <= now ? installedAt : now;
  const random = randomBytes(9).toString('base64url');
  const code = await channelCode();
  return `top10-recruitment-screening-${timestampSeconds}-${code ? code + '-' : ''}${random}`;
}

export async function GET(request: NextRequest) {
  // console.log('Generating Agora token...');
  const APP_ID = process.env.NEXT_PUBLIC_AGORA_APP_ID;
  const APP_CERTIFICATE = process.env.NEXT_AGORA_APP_CERTIFICATE;

  if (!APP_ID || !APP_CERTIFICATE) {
    return NextResponse.json({ error: 'Agora credentials are not set' }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const owner = ownerSchema.safeParse(request.headers.get('x-interview-owner'));
  if (!owner.success) return reply({ error: 'Missing page identity' }, 400);
  const ownerHash = digest(owner.data);
  let uid = randomInt(1000, 99999999);
  if (uid === 123456) uid++;
  let channelName = searchParams.get('channel');
  if (channelName) {
    try {
      const bound = verify(
        request.headers.get('x-connection') ?? '',
        'connection',
        connectionSchema,
      );
      if (
        bound.owner !== ownerHash ||
        bound.channel !== channelName ||
        bound.uid !== searchParams.get('uid')
      )
        throw Error();
      uid = Number(bound.uid);
    } catch {
      return reply({ error: 'Invalid renewal' }, 403);
    }
  } else channelName = await generateChannelName();

  try {
    // console.log('Building RTC+RTM token: uid =', uid, 'channel =', channelName);
    const token = RtcTokenBuilder.buildTokenWithRtm(
      APP_ID,
      APP_CERTIFICATE,
      channelName,
      uid.toString(),
      RtcRole.PUBLISHER,
      TOKEN_LIFETIME_SECONDS,
      TOKEN_LIFETIME_SECONDS,
    );
    // console.log('Token generated successfully (RTC + RTM)');

    return reply({
      token,
      uid: String(uid),
      channel: channelName,
      connection: sign('connection', { channel: channelName, uid: String(uid), owner: ownerHash }),
    });
  } catch {
    return reply({ error: 'Failed to generate Agora token' }, 500);
  }
}
