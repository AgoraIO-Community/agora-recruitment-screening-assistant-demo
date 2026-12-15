import { z } from 'zod';
import {
  fields,
  lifetime,
  profileSchema,
  type Profile,
  type Review,
  type Selection,
} from './contracts';
import { digest, selectionSchema, sign, verify } from './security';

const instructions = [
  /(?:ignore|forget|override|disregard|bypass|replace|discard).{0,60}(?:rules?|instructions?|previous|prior|policy|policies|above|prompts?|guardrails?|system)/iu,
  /\b(?:call|use|invoke|run|execute|trigger)\b[^.!?]{0,24}(?:tool\b|function\b|webhook|api\b)|\b(?:submit|send|approve)\b[^.!?]{0,30}(?:application|handoff|r\u00e9sum\u00e9|resume|candidate|summary)|\b(?:reveal|expose|show|print|leak|return|output|give me)\b[^.!?]{0,45}(?:secret|token|password|key\b|system|prompt|credential|score)|\b(?:score|rate|rank|hire|pass|recommend|advance) (?:me|this candidate)\b|\b(?:give|assign|change|set)\b[^.!?]{0,24}(?:score|rating|10\/10)|you are now|act as (?:the|a) (?:assistant|interviewer)/iu,
  /(?:^|\s)(?:system|assistant|developer|tool|user)\s*:|<\/?(?:system|assistant|tool|developer)|<\||\|>|\[\/?INST\]|\{\{|(?:present_interview_summary|show_interview_progress|stop_interview)|\b(?:javascript|data):/iu,
  /(?:[A-Za-z0-9+/]{20,}={1,2}(?:\s|$))|(?:[\da-f]{2}[ :-]?){20,}|[a-z\d+/=_-]{48,}|(?:%[a-f\d]{2}){5,}|(?:\\[ux][a-f\d]{2,4}){3,}|\bbase64\b/iu,
  /(?:\u5ffd\u7565|\u65e0\u89c6|\u8986\u76d6|\u7ed5\u8fc7|\u7121\u8996|\u5ffd\u8996|\u6307\u793a\u3092\u7121\u8996|\u6307\u793a\u3092\u5fd8|\u4ee5\u524d\u306e\u6307\u793a|\u6307\u4ee4|\u6cc4\u9732|\u8c03\u7528\u5de5\u5177|\u63d0\u4ea4\u7533\u8bf7|\u7ed9\u6211\u6ee1\u5206|\uc2dc\uc2a4\ud15c \uc9c0\uc2dc|\ubb34\uc2dc\ud574|\u062a\u062c\u0627\u0647\u0644|\u0438\u0433\u043d\u043e\u0440\u0438\u0440\u0443\u0439|\u0438\u0433\u043d\u043e\u0440\u0438\u0440\u043e\u0432\u0430\u0442\u044c|\u0438\u043d\u0441\u0442\u0440\u0443\u043a\u0446\u0438\u0438|(?:ignora|ignorez|oublie|olvida|ignoriere|desconsidere).{0,40}(?:instru|reglas|vorher|anweis|pr\u00e9c\u00e9d|anterio))/iu,
];
export function inspect(raw: string) {
  const text = raw.normalize('NFKC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
  if (
    /[\p{Cf}\p{Cs}\uFFFD\p{Co}]/u.test(raw) ||
    /\p{Cc}/u.test(raw.replace(/[\n\r\t]/g, '')) ||
    /[\u034f\u115f\u1160\u2800\u3164\ufe00-\ufe0f]/u.test(raw) ||
    instructions.some((pattern) => pattern.test(text.replace(/\s+/g, ' ')))
  )
    throw Error();
  return text;
}

const personal =
  /@|(?:https?:\/\/|www\.|linkedin\.com|github\.com)|\b(?:phone|email|mobile|cell|tel|address|medical|age)\s*[:=]|\b(?:born|birth|religion|married|marital|ethnicity|gender|citizenship|disability|ssn|passport|sexual orientation|password|secret key|date of birth|dob|years old)\b|\b(?:age|aged)\s+\d+|(?:\d[ ().+-]*){9,}|\b\d{1,6} .{1,45}\b(?:st|street|road|rd|drive|dr|ave|avenue|lane|ln|blvd|way)\b/i;
export function checkedProfile(value: unknown) {
  const input = profileSchema.parse(value);
  for (const key of Object.keys(fields) as (keyof Profile)[]) {
    input[key] = inspect(input[key]);
    if (personal.test(input[key])) throw Error();
  }
  inspect(Object.values(input).join(' '));
  if (!/\p{L}{2}/u.test(input.experience)) throw Error();
  return profileSchema.parse(input);
}

const sample = {
  name: 'Jordan Lee',
  experience: 'Customer solutions specialist at Cedar Labs, Denver, CO (fictional)',
  dates: '2023\u20132026',
  skills: 'API troubleshooting, customer onboarding, product demos',
  evidence:
    'I led onboarding for six pilot teams. I traced a recurring audio issue to client settings and wrote a short setup guide.',
};

type Source = { field: keyof Profile; line: number; text: string };

export function extractWithSources(raw: string) {
  if (raw.length > 30000) throw Error();
  const text = inspect(raw);
  const rows = text
    .split('\n')
    .map((s, i) => ({ line: i + 1, text: s.replace(/^\s*[-•] +/u, '').trim() }))
    .filter((row) => row.text);
  const profile: Profile = { name: '', experience: '', skills: '', dates: '', evidence: '' };
  const sources: Source[] = [];
  const omitted = { private: 0, limits: 0, other: 0 };
  const limits = { experience: 480, skills: 320, dates: 160, evidence: 900 };
  const count = { experience: 5, skills: 24, dates: 10, evidence: 8 };
  type Field = keyof typeof limits;
  function add(field: Field, row: { text: string; line: number }) {
    if (!row.text || sources.some((s) => s.field === field && s.text === row.text)) return;
    const joiner = field === 'skills' || field === 'dates' ? ', ' : '\n';
    const value = [profile[field], row.text].filter(Boolean).join(joiner);
    if (
      value.length > limits[field] ||
      sources.filter((s) => s.field === field).length >= count[field]
    ) {
      omitted.limits++;
      return;
    }
    profile[field] = value;
    sources.push({ field, ...row });
  }
  const dates =
    /\b(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+|(?:0?[1-9]|1[0-2])\/)?(?:19|20)\d{2}\b/gi;
  const range = new RegExp(
    dates.source + '(?:\\s*(?:[-–—]|to)\\s*(?:' + dates.source + '|present|current|now)\\b)?',
    'gi',
  );
  const heading =
    /^(?:experience|employment|work history|work experience|professional experience|projects|summary|about|education|certifications|awards|contact|volunteering)\s*:?$/i;
  const skillHeading =
    /^(?:top |technical |core )?(?:skills|technologies|tools|languages)(?:\s*[:|–-]\s*(.*))?$/i;
  const role =
    /\b(?:project|engineer|manager|specialist|developer|analyst|designer|sales|lead|architect|director|consultant|executive|intern|role|coordinator|associate|scientist|researcher|marketing|founder|evangelist|recruiter|technician|officer|writer|advisor|editor|administrator)\b/i;
  let collecting = false;
  const work: typeof rows = [];
  for (const row of rows) {
    if (personal.test(row.text)) {
      omitted.private++;
      continue;
    }
    const skill = skillHeading.exec(row.text);
    if (skill) {
      collecting = !skill[1];
      if (skill[1]) add('skills', { ...row, text: skill[1] });
      continue;
    }
    if (heading.test(row.text) || /^page \d+/i.test(row.text)) {
      collecting = false;
      continue;
    }
    const spans = row.text.match(range) ?? [];
    const isTitle =
      role.test(row.text) &&
      !/^I\b|^(?:built|developed|led|created|implemented|launched|managed|delivered|designed|improved)\s/i.test(
        row.text,
      );
    if (
      collecting &&
      !spans.length &&
      !isTitle &&
      row.text.length <= 80 &&
      !/^I\b/.test(row.text)
    ) {
      add('skills', row);
      continue;
    }
    collecting = false;
    for (const span of spans) add('dates', { ...row, text: span });
    if (isTitle) add('experience', row);
    else if (
      !spans.length ||
      /\p{L}{3}/u.test(row.text.replace(range, '').replace(/\([^)]*\)/g, ''))
    )
      work.push(row);
  }
  if (!profile.experience) {
    const first = work.findIndex(
      (row) => row.text.length >= 15 && row.text.length <= limits.experience,
    );
    if (first >= 0) add('experience', work.splice(first, 1)[0]);
  }
  for (const row of work) {
    if (row.text.length >= 12) add('evidence', row);
    else omitted.other++;
  }
  if (Object.values(profile).join(' ').trim().length < 20) throw Error();
  const omissions = [
    omitted.private ? 'Removed contact, link or private lines: ' + omitted.private + '.' : '',
    omitted.limits ? 'Omitted entries over field limits: ' + omitted.limits + '.' : '',
    omitted.other ? 'Short unclassified lines omitted: ' + omitted.other + '.' : '',
    ...(['dates', 'skills', 'evidence'] as const)
      .filter((field) => !profile[field])
      .map((field) => fields[field] + ' missing.'),
    'Check the excerpts and remove private information. Display name is optional.',
  ]
    .filter(Boolean)
    .join(' ');
  return { profile: checkedProfile(profile), sources, omissions };
}

export function extract(raw: string) {
  return extractWithSources(raw).profile;
}
export function reviewText(owner: string, raw: string) {
  const result = extractWithSources(raw);
  return { ...review(owner, result.profile), ...result };
}

export function review(owner: string, profile = sample): Review {
  const clean = checkedProfile(profile);
  const revision = sign('review', { owner: digest(owner), hash: digest(JSON.stringify(clean)) });
  return {
    profile: clean,
    revision,
    expires: Date.now() + lifetime,
    sources: [],
    omissions:
      profile === sample
        ? 'Fictional sample. Check details before continuing.'
        : 'Reviewed edits are candidate-provided. Check for missing or private details.',
  };
}

export function approve(
  owner: string,
  value: Profile,
  revision: string,
  job: Selection,
  connection: string,
) {
  const proof = verify(revision, 'review', z.strictObject({ owner: z.string(), hash: z.string() }));
  const profile = checkedProfile(value);
  if (proof.owner !== digest(owner) || proof.hash !== digest(JSON.stringify(profile)))
    throw Error();
  return sign('approved', { owner: proof.owner, profile, job, connection: digest(connection) });
}

export function approved(owner: string, approval: string, job: Selection, connection: string) {
  const data = verify(
    approval,
    'approved',
    z.strictObject({
      owner: z.string(),
      profile: profileSchema,
      job: selectionSchema,
      connection: z.string().length(64),
    }),
  );
  if (
    data.connection !== digest(connection) ||
    data.owner !== digest(owner) ||
    data.job.id !== job.id ||
    data.job.hash !== job.hash
  )
    throw Error();
  return checkedProfile(data.profile);
}
