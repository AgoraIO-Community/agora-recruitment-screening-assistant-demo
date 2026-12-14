'use client';

import { ChevronDown } from 'lucide-react';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';

const questions = [
  {
    question: 'Is this an application?',
    answer:
      'No. This is a ten-minute practice call using a public Agora job posting. We never score you, make hiring decisions, submit notes or create a recruiter record. Opening the posting is separate.',
  },
  {
    question: 'How do I start?',
    answer:
      'Choose a listed role, review the fictional sample or your own anonymized details and check any changes. Confirm your review and consent, then select Start screening interview. Allow microphone access and speak in English.',
  },
  {
    question: 'Which résumés work?',
    answer:
      'Paste experience or upload a text PDF, including a LinkedIn export, up to the upload limit shown on this page, 10 pages and 30,000 characters. Our server checks the document in memory. We cannot read a profile URL. Simple web and email links are discarded. Scans, active documents or uncertain visibility may require paste or Sample. A declined file is unrelated to your qualifications.',
  },
  {
    question: 'Who sees my details?',
    answer:
      'Use fictional or anonymized examples without secrets. At startup the approved fields and job description go to Agora and the configured model services. Voice, captions and notes are subject to provider retention. Your page holds a temporary copy. Clear or reload to remove it. Manage any downloads separately.',
  },
  {
    question: 'Can I skip a question or ask about the role?',
    answer:
      'Yes. Pause, skip, repeat, correct a detail or end at any time. Ask about responsibilities in the selected posting. Check unpublished pay, benefits and next steps with a recruiter yourself.',
  },
  {
    question: 'How do I correct my notes?',
    answer:
      'Request notes during the call. If delivery is missed, request them again. Sync topic asks for progress and notes again. Even without tools, completed turns produce a local draft. Link skipped questions to later answers or leave them unanswered. Compare the draft to your transcript and confirm to download a local copy. Start again clears this page.',
  },
  {
    question: 'What if the interview cannot start?',
    answer:
      'Refresh stale postings and select a different role if one closed. Check your profile, microphone permissions and Agora configuration. Use HTTPS or localhost. You can retry here.',
  },
];

export function ScenarioFaq() {
  return (
    <DialogContent className="demo-inspector demo-faq-drawer">
      <DialogHeader className="demo-faq-heading">
        <DialogTitle>Frequently asked questions</DialogTitle>
        <DialogDescription>How to get started, what to ask, and what to expect.</DialogDescription>
      </DialogHeader>
      <div className="demo-faq-list">
        {questions.map(({ question, answer }) => (
          <details className="demo-faq-item" key={question}>
            <summary>
              <span>{question}</span>
              <ChevronDown className="demo-faq-chevron" size={16} aria-hidden="true" />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </DialogContent>
  );
}
