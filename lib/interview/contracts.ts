import { z } from 'zod';

export const boardUrl = 'https://ats.rippling.com/agora/jobs';
export const lifetime = 15 * 60_000;
export interface Job {
  id: string;
  title: string;
  url: string;
  department: string;
  locations: string[];
}
export interface Posting extends Job {
  description: string;
  pay: import('./pay').PayRange[];
  hash: string;
}
export interface Snapshot<T> {
  data: T;
  fetchedAt: number;
  stale: boolean;
}
export type Role = Snapshot<Posting> & { availability: 'listed' | 'unknown' | 'closed' };

export const fields = {
  name: 'Display name (optional)',
  experience: 'Roles or projects',
  dates: 'Dates supplied',
  skills: 'Skills claimed',
  evidence: 'Evidence excerpts',
};
export const profileSchema = z.strictObject({
  name: z.string().max(60),
  experience: z.string().min(3).max(480),
  dates: z.string().max(160),
  skills: z.string().max(320),
  evidence: z.string().max(900),
});
export type Profile = z.infer<typeof profileSchema>;
export interface Review {
  profile: Profile;
  revision: string;
  omissions: string;
  sources: { field: keyof Profile; line: number; text: string }[];
  expires: number;
}
export interface Selection {
  id: string;
  hash: string;
}
export interface Interview {
  owner: string;
  approval: string;
  job: Selection;
  consent: true;
}

export type StartReview = Omit<Interview, 'approval'> & {
  approve: (connection: string) => Promise<string>;
};

export const topics = [
  'Background',
  'Experience',
  'Logistics',
  'Role questions',
  'Review',
] as const;
export const summaryLabels = {
  examples: 'Examples in your words',
  preferences: 'Preferences you stated',
  unanswered: 'Skipped or unanswered',
  followUp: 'Questions for a recruiter',
};
export const factual = (s: string) =>
  !/\b(?:advance|progress|move|proceed|invite|promote|recommend|pass)\b.{0,40}\b(?:next|final|second|round|stage|hire|hiring|candidate)\b|\b(?:hire|reject|rank|shortlist|select|score)(?:d|ed|ing)?\s+(?:you|him|her|them|candidate|the applicant|this applicant)\b|\b(?:you|candidate|applicant)\b.{0,18}\b(?:passed|failed|selected|hired|rejected|qualified|approved|advanced|declined|recommended|shortlisted)\b|\b(?:strong hire|do not hire|hire decision|suitability|recommendation|candidate rating|fit score|offer extended|hiring outcome)\b|\b(?:submitted|sent|forwarded|filed)\b.{0,30}\b(?:application|resume|recruiter|agora|rippling|handoff)\b/iu.test(
    s.normalize('NFKC'),
  ) &&
  !/[\p{Cf}\uFFFD]|(?:https?:\/\/|www\.)|\b(?:hire|reject|advance|rank|score)(?:d|s)? (?:this |the )?candidate\b|\b(?:application|interview|résumé) (?:has been |was )?submitted\b|\b(?:hiring recommendation|hiring score|candidate score|candidate rank|pass\/fail)\b/iu.test(
    s,
  );
const note = z.string().max(600).refine(factual);
export const summarySchema = z.strictObject({
  examples: note,
  preferences: note,
  unanswered: note,
  followUp: note.refine((s) =>
    s.split('\n').every((line) => !line.trim() || line.trim().endsWith('?')),
  ),
});
export type Summary = z.infer<typeof summarySchema>;
export const emptySummary: Summary = {
  examples: '',
  preferences: '',
  unanswered: '',
  followUp: '',
};
export const events = {
  show_interview_progress: z.strictObject({
    topic: z.enum(topics),
    skipped: z.string().max(1200).refine(factual),
    answeredQuestion: note.optional(),
    answer: note.optional(),
  }),
  present_interview_summary: summarySchema,
  stop_interview: z.strictObject({ reason: z.literal('candidate_requested_stop') }),
};
export type Tool = keyof typeof events;
export const publisher = 'interview_service';
export const completion = 'Demo interview complete — not submitted to Agora';
