import type { CandidateWorkspaceSnapshot } from '@/types/screening';

// The initial GET assigns the signed browser identity. All callers share it while pending.
let opening: Promise<CandidateWorkspaceSnapshot> | undefined;

export function openBrowserWorkspace(): Promise<CandidateWorkspaceSnapshot> {
  opening ??= fetch('/api/workspace', { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) throw new Error('Could not open your workspace. Please retry.');
      return await response.json() as CandidateWorkspaceSnapshot;
    })
    .finally(() => { opening = undefined; });
  return opening;
}
