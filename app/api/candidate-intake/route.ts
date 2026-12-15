import { pdfLimit } from '@/lib/interview/runtime';
import { z } from 'zod';
import { profileSchema } from '@/lib/interview/contracts';
import { approve, checkedProfile, reviewText, review } from '@/lib/interview/profile';
import {
  boundedBytes,
  ownerSchema,
  readJson,
  reply,
  selectionSchema,
} from '@/lib/interview/security';
import { parsePdf, PdfFailure } from '@/lib/interview/pdf';

export const runtime = 'nodejs';
const commands = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('sample') }),
  z.strictObject({ action: z.literal('paste'), text: z.string().max(30000) }),
  z.strictObject({ action: z.literal('edit'), profile: profileSchema }),
  z.strictObject({
    action: z.literal('approve'),
    connection: z.string().min(1).max(2048),
    confirmed: z.literal(true),
    revision: z.string().max(2048),
    profile: profileSchema,
    job: selectionSchema,
  }),
]);

export async function POST(request: Request) {
  const pdf = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/pdf';
  let stage = 'owner';
  const start = Date.now();
  try {
    const owner = ownerSchema.parse(request.headers.get('x-interview-owner'));
    if (pdf) {
      // Send only the extension, never a potentially identifying filename.
      stage = 'extension';
      if (request.headers.get('x-file-extension') !== '.pdf') throw Error();
      stage = 'body';
      const bytes = await boundedBytes(request, pdfLimit());
      try {
        stage = 'parser';
        const text = await parsePdf(bytes);
        stage = 'review';
        return reply(reviewText(owner, text));
      } finally {
        bytes.fill(0);
      }
    }
    stage = 'media-type';
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw Error();
    const input = commands.parse(await readJson(request, 128000));
    switch (input.action) {
      case 'sample':
        return reply(review(owner));
      case 'paste':
        return reply(reviewText(owner, input.text));
      case 'edit':
        return reply(review(owner, checkedProfile(input.profile)));
      case 'approve':
        return reply({
          approval: approve(owner, input.profile, input.revision, input.job, input.connection),
        });
    }
  } catch (error) {
    if (process.env.VERCEL_ENV === 'preview' && (pdf || request.headers.has('x-file-extension'))) {
      const failure = error instanceof PdfFailure ? error : undefined;
      console.warn('PDF intake rejected', {
        stage: failure?.stage ?? stage,
        exit: failure?.exit,
        signal: failure?.signal,
        elapsedMs: Date.now() - start,
        node: process.version,
      });
    }
    return reply(
      {
        error:
          'Could not verify this revision. Use a readable text PDF without actions, paste work details without private information or instructions, or use the sample. Expired reviews must be checked again.',
      },
      422,
    );
  }
}
