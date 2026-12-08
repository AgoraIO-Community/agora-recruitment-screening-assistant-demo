import { NextRequest, NextResponse } from 'next/server';
import { ScreeningError, listRecruiterQueue } from '@/lib/screening-store';
import { extractRecruiterTokenFromHeaders } from '@/lib/session-auth';

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);

    // Strictly reject any candidate-scoped session or candidate identity parameter/header.
    if (
      request.headers.get('x-demo-session') !== null ||
      request.headers.get('x-candidate-id') !== null ||
      searchParams.has('candidateId')
    ) {
      return NextResponse.json(
        {
          error: 'recruiter_role_required',
          message: 'Candidate sessions and identities cannot access the recruiter review queue.',
        },
        { headers: privateHeaders, status: 403 },
      );
    }

    const explicitRole = request.headers.get('x-viewer-role')?.trim();
    const viewerRole = explicitRole || 'recruiter';
    const recruiterToken = extractRecruiterTokenFromHeaders(request.headers) ?? '';

    const queue = listRecruiterQueue({
      viewerRole,
      recruiterToken,
    });

    return NextResponse.json(queue, { headers: privateHeaders });
  } catch (error) {
    if (error instanceof ScreeningError) {
      return NextResponse.json(
        { error: error.code, message: error.message },
        { headers: privateHeaders, status: error.status },
      );
    }
    console.error('GET /api/recruiter error:');
    return NextResponse.json(
      {
        error: 'recruiter_queue_error',
        message: 'Failed to load recruiter queue.',
      },
      { headers: privateHeaders, status: 500 },
    );
  }
}

export async function POST() {
  return NextResponse.json(
    {
      error: 'read_only_queue',
      message:
        'The human recruiter review queue is read-only; automated status changes and scores are disabled.',
    },
    { headers: privateHeaders, status: 405 },
  );
}
