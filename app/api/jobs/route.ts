import { board } from '@/lib/interview/jobs';
import { reply } from '@/lib/interview/security';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id');
  try {
    if (id === null) return reply(await board.jobs());
    const job = await board.role(id);
    return job
      ? reply(job)
      : reply(
          { availability: 'closed', error: 'This role is no longer listed. Choose another role.' },
          410,
        );
  } catch {
    return reply(
      {
        availability: 'unknown',
        error: 'Posting unavailable or could not be verified. Retry or visit the official board.',
      },
      503,
    );
  }
}
