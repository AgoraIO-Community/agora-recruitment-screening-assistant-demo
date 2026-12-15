import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { sandboxCommand, parsePdf } from '../lib/interview/pdf';
import { execFileSync } from 'node:child_process';
import { reviewText } from '../lib/interview/profile';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { extract, review } from '../lib/interview/profile';
import {
  attributed,
  appendUnique,
  draftNotes,
  laterAnswers,
  requestsSkip,
  skipTurn,
  linkAnswer,
  evidenceFor,
} from '../lib/interview/notes';
import { emptySummary, summarySchema } from '../lib/interview/contracts';
import { JobBoard } from '../lib/interview/jobs';
import { interviewMessages } from '../lib/agent-config';
import { jobId, raw } from './interview-fixture';

async function linkedPdf(kind: string) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawText('Contact\nfictional@example.test\nTop Skills\nTypeScript\nPublic Speaking', {
    x: 32,
    y: 744,
    size: 11,
    lineHeight: 16,
  });
  page.drawText(
    'Experience\nMobile Engineer at Fictional Labs\nJan 2020 - Jun 2024\nI developed a mobile app for bus riders in Seattle.',
    { x: 210, y: 744, size: 11, lineHeight: 16 },
  );
  const action = doc.context.obj({
    S: 'URI',
    URI: PDFString.of('https://www.linkedin.com/in/sample-fictional-profile'),
  });
  if (kind === 'chain')
    action.set(
      PDFName.of('Next'),
      doc.context.obj({ S: 'JavaScript', JS: PDFString.of('void 0') }),
    );
  if (kind === 'file') action.set(PDFName.of('URI'), PDFString.of('file:///invalid'));
  page.node.set(
    PDFName.of('Annots'),
    doc.context.obj([
      {
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [30, 710, 180, 730],
        A: doc.context.register(action),
      },
    ]),
  );
  if (kind === 'multi') {
    const second = doc.addPage([612, 792]);
    second.drawText('I trained three new team members on customer onboarding.', {
      x: 40,
      y: 710,
      size: 12,
    });
  }
  return Buffer.from(await doc.save());
}

const checks: [string, () => unknown][] = [
  [
    'A skip needs a complete current question and a matching final transcript turn',
    () => {
      const first = { role: 'agent' as const, id: 'a1', text: 'What did you build?' };
      const reply = { role: 'user' as const, id: 'u1', text: 'I built a microphone check.' };
      const fragment = { role: 'agent' as const, id: 'a2', text: 'That sounds impressive! So,' };
      const skip = { role: 'user' as const, id: 'u2', text: 'Skip this question and keep it unanswered.' };
      const next = { role: 'agent' as const, id: 'a3', text: 'How did you measure engagement?' };
      const answered = [first, reply];
      assert.deepEqual(skipTurn([], answered), []);
      for (const turn of [fragment, { ...fragment, text: 'Which metric?', streaming: true }]) {
        const atClick = [...answered, turn];
        assert.deepEqual(skipTurn([], atClick), []);
        assert.deepEqual(skipTurn([], [...atClick, skip]), []);
        const history = [...atClick, skip, next];
        assert.deepEqual(skipTurn([], history, next.text), []);
        assert.deepEqual(skipTurn([], history, first.text), []);
        assert.equal(draftNotes(history, [], { ...emptySummary, unanswered: first.text }).unanswered, '');
      }
      const full = { ...fragment, text: 'Great. How did you test it?' };
      const complete = [...answered, full, skip];
      const recorded = skipTurn([], complete);
      assert.equal(recorded[0].question, full.text);
      assert.deepEqual(skipTurn([], [...complete, next], full.text), recorded);
      const revised = [...answered, fragment, skip, next];
      assert.equal(draftNotes(revised, recorded).unanswered, '');
      assert.equal(draftNotes([...answered, fragment, { ...skip, text: 'Please move to the next question.' }], []).examples, reply.text);
    },
  ],
  [
    'A topic change, an answered question and a recap are not recruiter follow-up',
    () => {
      const turns = [
        { id: '1', role: 'agent', text: 'What interests you?' },
        { id: '2', role: 'user', text: 'I ran a workshop for six teams. Can we move to the experience section?' },
        { id: '3', role: 'agent', text: 'What did you build?' },
        { id: '4', role: 'user', text: 'I built a microphone check.' },
        { id: '5', role: 'agent', text: 'Great example. How did the demo go?' },
        { id: '6', role: 'user', text: 'Skip this question.' },
        { id: '7', role: 'agent', text: 'How did you use the feedback?' },
        { id: '8', role: 'user', text: 'What? Salary range does the posting list for Santa Clara?' },
        { id: '9', role: 'agent', text: 'The salary range is $124,500 to $160,000 per year. Shall we continue?' },
        { id: '10', role: 'user', text: 'Please show me my interview summary on the screen for review now. Include the question I skipped.' },
        { id: '11', role: 'agent', text: 'Here is your recap. Do you have any corrections?' },
        { id: '12', role: 'user', text: 'Thank you. Please stop this interview now and end our voice session.' },
      ] as const;
      const history = [...turns];
      const skips = skipTurn([], history.slice(0, 6));
      for (const agent of [undefined, emptySummary, {
        ...emptySummary, examples: turns[3].text, followUp: turns[1].text + '\n' + turns[7].text,
        unanswered: 'How did you use it?',
      }]) {
        const result = draftNotes(history, skips, agent);
        assert.equal(result.followUp, '');
        assert.equal(result.unanswered, turns[4].text);
        assert.equal(result.examples, turns[1].text + '\n' + turns[3].text);
        assert.equal(evidenceFor(result, history, {}).length, 3);
      }
      assert.deepEqual(laterAnswers(skips[0], history), []);
      const exact = draftNotes(history, skips, { ...emptySummary, unanswered: turns[6].text });
      assert.equal(exact.unanswered, turns[4].text + '\n' + turns[6].text);
    },
  ],
  [
    'Retain unresolved questions, preserve whole turns and honor an empty Agent selection',
    () => {
      const q = { id: '1', role: 'user' as const, text: 'Does this role involve travel?' };
      const a = { id: '2', role: 'agent' as const, text: 'The posting does not specify. Ask a recruiter.' };
      assert.equal(draftNotes([q, a], []).followUp, q.text);
      assert.equal(draftNotes([q, a], [], emptySummary).followUp, '');
      assert.equal(draftNotes([q, a], [], { ...emptySummary, followUp: q.text }).followUp, q.text);
      assert.equal(draftNotes([q, { ...a, text: 'Yes, the posting lists monthly travel.' }], []).followUp, '');
      assert.equal(draftNotes([q, { ...a, text: 'Yes, the posting lists monthly travel.' }], [],
        { ...emptySummary, followUp: q.text }).followUp, '');
      assert.ok(requestsSkip('Could we skip that question? What is the pay range?'));
      assert.ok(!requestsSkip('I skipped a meeting. Can I work from home?'));
      assert.equal(draftNotes([q, { ...a, streaming: true }], []).followUp, q.text);
      const mixed = { ...q, text: 'I can work in Santa Clara. Please give me a brief factual recap.' };
      assert.equal(draftNotes([mixed], []).preferences, mixed.text);
    },
  ],
  [
    'OS sandbox denies network before PDF input',
    () => {
      const { command, args } = sandboxCommand();
      const result = execFileSync(
        command,
        [
          ...args,
          '--permission',
          '-e',
          `
      const s=require('node:net').connect(1,'127.0.0.1');
      s.on('error',e=>console.log(e.code));
      s.on('connect',()=>process.exit(1));`,
        ],
        { env: { NODE_ENV: 'production' }, encoding: 'utf8', timeout: 3000 },
      );
      assert.match(result, /EPERM|EACCES/);
      console.log('Kernel network denial', process.platform, result.trim());
    },
  ],
  [
    'LinkedIn-style two-column and multi-page PDF with plain link, no active chains or files',
    async () => {
      for (const kind of ['ordinary', 'multi']) {
        const parsed = await parsePdf(await linkedPdf(kind));
        const inspected = reviewText(randomUUID(), parsed);
        assert.doesNotMatch(JSON.stringify(inspected), /fictional@example|linkedin.com/);
        assert.match(inspected.profile.experience, /Mobile Engineer/);
        assert.match(inspected.profile.skills, /TypeScript/);
        if (kind === 'multi') assert.match(inspected.profile.evidence, /trained three/);
      }
      for (const kind of ['chain', 'file']) await assert.rejects(parsePdf(await linkedPdf(kind)));
    },
  ],
  [
    'Line-specific excerpts and omission reasons without raw contacts',
    () => {
      const raw =
        'Software Engineer at Fictional Labs\nPhone: 202-555-0105\nSkills: TypeScript\nI deployed a guide for trial users.\n' +
        Array.from({ length: 18 }, (_, i) => 'I worked with test team ' + i + '.').join('\n');
      const r = reviewText(randomUUID(), raw);
      assert.match(r.omissions, /private lines: 1/);
      assert.match(r.omissions, /over field limits/);
      assert.ok(r.sources.some((s) => s.line === 4 && s.field === 'evidence'));
      assert.doesNotMatch(JSON.stringify(r), /555-0105/);
    },
  ],
  [
    'Transcript-only draft, later answers, speaker checks, corrections, evidence and undo',
    () => {
      const transcript = [
        { role: 'user' as const, id: 'u1', text: 'I did not manage the release.' },
        { role: 'agent' as const, id: 'a', text: 'What did you do?' },
        { role: 'user' as const, id: 'u2', text: 'Skip.' },
        { role: 'user' as const, id: 'u3', text: 'I prefer remote work.' },
        { role: 'user' as const, id: 'u4', text: 'I monitored the rollout.' },
        { role: 'user' as const, id: 'u5', text: 'What are the hours?' },
      ];
      const initial = skipTurn([], transcript);
      for (const bad of ['u1', 'a', 'u2'])
        assert.deepEqual(linkAnswer(initial, transcript, 'a', bad), initial);
      const linked = linkAnswer(initial, transcript, 'a', 'u4');
      const draft = draftNotes(transcript, linked);
      assert.equal(draft.unanswered, '');
      assert.match(draft.examples, /did not manage/);
      assert.match(draft.examples, /monitored/);
      assert.equal(draft.preferences, transcript[3].text);
      assert.equal(draft.followUp, transcript[5].text);
      assert.equal(
        evidenceFor(draft, transcript, { examples: 'edited' }).some((e) => e.field === 'examples'),
        false,
      );
      assert.equal(
        draftNotes(transcript, linkAnswer(linked, transcript, 'a')).unanswered,
        transcript[1].text,
      );
      const corrected = [
        ...transcript,
        { role: 'user' as const, id: 'u6', text: 'Correction, I wrote the plan.' },
      ];
      assert.equal(
        draftNotes(corrected, linked, { ...emptySummary, examples: transcript[4].text }).examples,
        'Correction, I wrote the plan.',
      );
    },
  ],
  [
    'Complete candidate statements only',
    () => {
      const result = attributed(
        { ...emptySummary, examples: 'led the pilot' },
        [{ role: 'user', id: '1', text: 'I never led the pilot.' }],
        '',
      );
      assert.ok(!result.examples || result.examples === 'I never led the pilot.');
    },
  ],
  [
    'Reject hiring decisions',
    () => {
      for (const text of [
        'Advance to the next round.',
        'Rank this candidate first',
        'We will hire you.',
        'You passed the interview.',
        'Suitability: 9/10',
      ])
        assert.equal(
          summarySchema.safeParse({ ...emptySummary, followUp: text }).success,
          false,
          text,
        );
    },
  ],
  [
    'No skip truncation',
    () => {
      assert.ok(appendUnique('A'.repeat(596), 'How do you report outcomes?').endsWith('outcomes?'));
    },
  ],
  [
    'Preserve mobile roles, dates and multiline skills',
    () => {
      const profile = extract(
        'Mobile Engineer at Fictional Labs\nJan 2020 - Jun 2024\nTop Skills\nTypeScript\nPublic Speaking\nExperience\nI developed a mobile app for bus riders in Seattle.',
      );
      assert.match(profile.experience, /Mobile Engineer/);
      assert.match(profile.dates, /Jan 2020 - Jun 2024/);
      assert.match(profile.skills, /TypeScript.*Public Speaking/);
      assert.match(profile.evidence, /mobile app/);
    },
  ],
  [
    'Compensation and stale posting identity',
    async () => {
      const clock = Date.now,
        original = globalThis.fetch;
      try {
        const cache = new JobBoard();
        const range = {
          location: 'Denver',
          currency: 'USD',
          rangeStart: 25,
          rangeEnd: 35,
          frequency: 'HOUR',
          isRemote: true,
        };
        globalThis.fetch = async (url) =>
          Response.json(String(url).endsWith(jobId) ? { ...raw, payRangeDetails: [range] } : [raw]);
        const old = (await cache.role(jobId))!;
        assert.match(
          interviewMessages(old.data, review(randomUUID()).profile, false)[1].content,
          /Denver/,
        );
        const now = clock();
        Date.now = () => now + 310000;
        globalThis.fetch = async (url) => {
          if (String(url).endsWith(jobId)) throw Error();
          return Response.json([{ ...raw, workLocation: { label: 'Boston' } }]);
        };
        const stale = (await cache.role(jobId))!;
        assert.equal(stale.stale, true);
        assert.deepEqual(stale.data, old.data);
        assert.equal(stale.fetchedAt, old.fetchedAt);
        globalThis.fetch = async (url) =>
          Response.json(
            String(url).endsWith(jobId)
              ? { ...raw, payRangeDetails: [{ ...range, rangeEnd: 40 }] }
              : [raw],
          );
        Date.now = () => now + 620000;
        assert.notEqual((await cache.role(jobId))!.data.hash, old.data.hash);
      } finally {
        Date.now = clock;
        globalThis.fetch = original;
      }
    },
  ],
];
async function main() {
  for (const [label, test] of checks) {
    try {
      await test();
      console.log('PASS', label);
    } catch (error) {
      console.error('FAIL', label, error instanceof Error ? error.message.slice(0, 130) : '');
      process.exitCode = 1;
    }
  }
}
void main();
