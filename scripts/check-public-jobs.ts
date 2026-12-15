import assert from 'node:assert/strict';
import { JobBoard } from '../lib/interview/jobs';
import { payLabel } from '../lib/interview/pay';
import { interviewMessages } from '../lib/agent-config';
import { review } from '../lib/interview/profile';
import { randomUUID } from 'node:crypto';
async function check() {
  const original = globalThis.fetch;
  const upstream = new Map<string, unknown>();
  globalThis.fetch = async (url, opts) => {
    const response = await original(url, opts);
    assert.equal(response.status, 200);
    const json = await response.clone().json();
    if (Array.isArray(json)) console.log('Public rows', json.length);
    else
      upstream.set(
        json.uuid,
        (json.payRangeDetails ?? []).map((v: { location: string }) => ({
          ...v,
          location: v.location.trim(),
        })),
      );
    return response;
  };
  try {
    const board = new JobBoard();
    const { data, fetchedAt } = await board.jobs();
    console.log(new Date(fetchedAt).toISOString(), 'Unique jobs', data.length);
    let withPay = 0;
    for (const item of data) {
      const role = await board.role(item.id);
      assert.ok(role && !role.stale);
      const { pay } = role.data;
      assert.deepEqual(pay, upstream.get(item.id));
      const context = JSON.parse(
        interviewMessages(role.data, review(randomUUID()).profile, false)[1].content,
      );
      assert.deepEqual(context.untrusted_public_posting.published_pay_by_location, pay);
      if (pay.length) withPay++;
      console.log(
        item.title,
        item.url,
        role.data.hash,
        pay.map(payLabel).join(' | ') || 'unpublished',
      );
    }
    console.log('Verified', data.length, 'listings, including', withPay, 'with published pay.');
  } finally {
    globalThis.fetch = original;
  }
}
check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
