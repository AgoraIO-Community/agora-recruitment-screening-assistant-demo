import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { GET as token } from '../app/api/generate-agora-token/route';
import { board } from '../lib/interview/jobs';
import { approve, review } from '../lib/interview/profile';

export const owner = randomUUID();
export function tokenRequest(url: string, connection = '') {
  return new NextRequest(url, {
    headers: { 'x-interview-owner': owner, 'x-connection': connection },
  });
}
export const jobId = '11111111-2222-4333-8444-555555555555';
export const raw = {
  uuid: jobId,
  url: 'https://ats.rippling.com/agora/jobs/' + jobId,
  board: { slug: 'agora' },
  name: 'Test Engineer',
  workLocation: { label: 'Austin, TX' },
  department: { label: 'Engineering' },
  description: {
    role: '<p>Investigate client issues and test recovery on the fictional team.</p>',
  },
};
export async function prepared() {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => Response.json(String(url).endsWith(jobId) ? raw : [raw]);
  const role = await board.role(jobId).finally(() => {
    globalThis.fetch = original;
  });
  const job = { id: jobId, hash: role!.data.hash };
  const data = await (
    await token(tokenRequest('http://localhost/api/generate-agora-token'))
  ).json();
  const profile = { ...review(owner).profile, experience: 'Corrected Solstice project' };
  const revision = review(owner, profile).revision;
  return {
    requester_id: data.uid,
    channel_name: data.channel,
    connection: data.connection,
    owner,
    job,
    consent: true,
    approval: approve(owner, profile, revision, job, data.connection),
  };
}
