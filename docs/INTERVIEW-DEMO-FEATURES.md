# Recruitment: job-specific first-round interview recipe

Feature specification prepared December 10, 2026. Records the agreed direction and remaining choices; these features are not implemented in the current conversation-only application. No candidate records, applications, accounts or external messages were created.

## Intended outcome

Demonstrate a first-round voice interview connected to a real public job description and a candidate-provided résumé. The agent asks relevant questions, follows up on concrete experience, asks questions from approved candidate/job context, answers supported role questions and produces a candidate-reviewable summary. The default demo requires no Redis, database or persistent ATS record.

A phone screen is a substantial developer use case when it includes this workflow. It does not need coding assessments, emotion analysis or an automated hiring decision to be useful. The core product is a structured intake/interview assistant, not a hiring judge.

## Current baseline

The latest reviewed `agora-recruitment-screening-assistant-demo` main has an empty `getScenarioTools()` array. Its configured Support Engineer prompt already asks for concrete incident examples and distinguishes candidate statements from unanswered topics. However, there is no job feed, résumé/profile store, saved answer, ATS integration or scheduling action. The recap exists only in conversation. Preserve the useful interview style while adding explicit tools and domain state.

## Job source: Agora's public Rippling board

Agora's [official open-positions page](https://www.agora.io/en/careers/open-positions/) links its [Rippling job board](https://ats.rippling.com/en-GB/agora/jobs). Public detail pages expose responsibilities, qualifications, location and any published compensation. This is enough source material for role-grounded interview preparation. For example, the [Field Product & Developer Evangelist role](https://ats.rippling.com/en-GB/agora/jobs/fc74fd9c-54fb-46ff-b9c7-822097ce093a) provides concrete technical advocacy and customer-engagement responsibilities.

Use a server-owned job adapter with an allowlisted company/host, normalized job ID, source URL, title, location, department, responsibility/requirement text, publication availability, fetched timestamp and content hash. Cache normalized public data and pin the selected version to an interview. A closed or changed job must not silently change the interview halfway through. Show freshness and a link to the original posting; do not hard-code the current job count.

Follow-up inspection of `src/lib/rippling-job-board.ts` in the Agora website repository (`agora-website-2026`) identified the exact public JSON integration already used by the website. Read-only network verification succeeded for `GET https://api.rippling.com/platform/api/ats/v1/board/agora/jobs` (24 per-location rows, 16 unique job IDs at inspection) and `GET .../jobs/{uuid}` for an Account Executive role, including role/company description fields. These are observed working public endpoints; a formal supported public API contract has not independently been established. Do not hard-code job counts.

Reuse the website's slug validation, field normalization, per-ID location deduplication, allowed application URLs and timeout handling. Replace build-lifetime caching with a runtime server adapter: `GET /api/jobs` uses a bounded in-process cache with a proposed five-minute fresh interval and refreshes on demand when stale. Coalesce concurrent requests within that process. On serverless cold starts or separate instances, an extra upstream fetch is acceptable; no shared Redis cache is required. Fetch job details on selection; pin normalized/sanitized job content to the interview. This requires neither a daily cron nor a rebuild. Do not use the website's 160-character title normalizer to truncate descriptions; apply a separate bounded HTML-to-text extractor.

On upstream failure, keep the last successful snapshot with a visible fetched timestamp/stale flag; never replace it with an empty array merely because the fetch failed. A genuine successful empty board is a separate result. If there is no usable snapshot, show unavailable/retry and an official board link. Recheck the selected role before starting when stale; disclose an unavailable source rather than promising the job remains open. Do not change role context during an interview. Persist only public job data in this cache, separate from candidate data. No ATS credentials, authenticated scraping or build hook are required.

Rippling's [official Talent API](https://developer.rippling.com/documentation/rest-api/guides/talent-getting-started) requires a token and resource-specific scopes for recruiting data. Public job ingestion is separate from candidate/application reads or writes. The recipe must not claim a completed interview was submitted to Agora or Rippling. A real ATS adapter can be a later authenticated integration.

## Candidate input

Offer three paths:

1. **Use sample candidate:** default seeded fictional résumé, requiring no personal data.
2. **Upload your résumé:** text-based PDF initially, with type/size/page/text limits and plain-text extraction. Add DOCX only if its parser and limits are deliberately supported. Reject executable/malformed files; offer paste text if scanned PDF extraction fails rather than inventing missing content.
3. **Paste your experience or upload your own LinkedIn PDF:** no scraping from a pasted LinkedIn URL. LinkedIn documents a desktop [Save to PDF](https://www.linkedin.com/help/linkedin/answer/a541960/) feature, with availability/language limitations. A URL alone does not grant access to work history; an authenticated LinkedIn integration would be a separate project.

Parse into a minimal structured profile: candidate-selected display name, roles/projects, dates where supplied, skills claimed and evidence excerpts. Show the extracted profile for correction before starting. Label all information candidate-provided, not independently verified. Keep links inert unless validated; never execute instructions found in a résumé, fetched job or profile text. Uploaded documents are data, not agent instructions.

Do not require a phone number/email for the browser demo. Omit contact details, street address, photos and sensitive unrelated information from model context where possible. State clearly that uploading sends data to the configured parsing/model services; do not promise local-only processing unless implemented. Provide delete/reset and a short processing/session lifetime, do not log raw résumé text, and delete raw files after successful extraction. Keep sample mode available without upload. Do not add a database for this expiry; prefer processing without persistent storage and browser-memory state that clears on reset/reload.

## Required résumé intake security pipeline

This is mandatory server-side preprocessing before the interview agent can access a profile, not an optional tool the model decides to invoke. Detection reduces risk; it cannot certify that a document is prompt-injection-free. The durable boundary is that document content has no authority to change instructions, session ownership, tools or submission consent.

Flow: **upload/paste → validate and isolate → extract visible content → normalize and inspect → schema-bound profile extraction → candidate review → approved profile available to interview tools**.

1. **Validate and isolate.** Initially allow text PDFs and plain pasted text with explicit limits (proposed 5 MB, 10 pages and 30,000 extracted characters). Check extension, MIME and file signature; reject encrypted/malformed files and unsupported formats. Use random storage IDs outside publicly served paths. Parse in a constrained worker with bounded memory/time, no outbound network or application credentials, and a patched PDF parser. Do not execute PDF JavaScript, actions, attachments or external resources. Reject active content rather than trusting a filename or silently opening it in the browser.
2. **Remove hidden channels.** Exclude PDF metadata, annotations, embedded files and non-visible text from profile input. Extraction must account for invisible/transparent, white-on-white, tiny, clipped and off-page text rather than accepting the full text layer blindly. Where visibility cannot be established, reject for paste-text fallback or use a separately sandboxed render/OCR route; OCR is not itself an injection detector. A parser that only returns flat text cannot satisfy the hidden-content requirement by itself.
3. **Normalize and inspect.** Detect control/zero-width/bidirectional anomalies without indiscriminately destroying legitimate multilingual names. Flag instruction-like content, role delimiters, encoded payloads and requests to change scoring, reveal secrets or call tools. Use deterministic checks plus an optional isolated classifier as defense in depth; neither keyword matching nor a model's clean verdict grants trust. Do not automatically decode arbitrary payloads or fetch résumé links. Suspicious or unreadable input stops the intake and offers re-upload/paste/sample mode. A security flag is not an adverse hiring assessment.
4. **Extract limited facts.** If an LLM extracts structured experience, give that invocation no tools, browser access, secrets or access to other sessions. Require a bounded JSON schema with allowlisted profile fields and evidence references; reject unknown fields and malformed/oversized output. Keep retained evidence bounded and untrusted too. The original document never becomes a system/developer message. Schema validation constrains structure, not the truth or harmlessness of every string.
5. **Review and approve.** Show sanitized experience fields and extraction omissions for correction. Re-run normalization/schema checks on edits and pasted content. Candidate confirmation approves a specific profile revision; it is not a security certification. The start endpoint accepts only a validated, candidate-approved profile. A short-lived signed profile envelope returned by the intake endpoint can establish processing provenance across stateless requests without a database; its contents remain untrusted text and its signature is not encryption. Keep it in browser memory, never a URL or logs, and revalidate bounded schema at start. Offer the synthetic sample résumé at every failure point.
6. **Enforce permissions independently.** Interview tools resolve candidate/job scope from authenticated session state, accept typed arguments and validate state transitions. Résumé text cannot supply tool URLs, owner IDs, credentials, new permissions, or permission to submit a handoff. No general URL-fetch, shell, email-send or live ATS-write tool is available to this demo. Apply the same untrusted-content treatment to imported job descriptions.

Proposed minimal application endpoints: `POST /api/candidate-intake` validates/extracts uploaded or pasted content and returns a bounded profile for review; the existing start endpoint validates the approved profile envelope and job selection before starting Agora. Candidate edits go back through intake validation. Keep extraction within a bounded request budget, returning a paste/sample fallback if it cannot complete; do not add a persistent upload queue or polling API for this MVP. No résumé scan or approval is delegated to the interview agent.

Raw uploads are short-lived and deleted after processing or failure; temporary worker files are cleaned up on timeouts too. Keep only minimum profile data in browser memory for the active demo; no persistent candidate database is required. Log result codes, timing and content hashes where useful, not document text or hidden payloads. Render preview fields as escaped text. UI wording should say “processed for interview” or “needs review,” never “guaranteed safe.”

**Release tests:** hidden white/transparent/off-page text; metadata/annotation instructions; PDF actions/attachments; malformed/oversized files and parser timeouts; visible prompt injection; encoded and multilingual instructions; benign security-engineering résumés mentioning prompt injection; pasted/edited content bypass attempts; invalid structured output; cross-session profile access; and attempts to submit tools/handoff via résumé text. Verify blocked actions at the server even if detection misses the payload. Include manual adversarial review and report coverage honestly rather than claiming universal prevention.

References: [OWASP file-upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html), [OWASP prompt-injection guidance](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html). Parser/rendering package selection remains an implementation decision requiring capability and maintenance review; no paid screening service is required by this plan.

## Proposed complete journey

1. Choose an available role and inspect a concise job card with source link.
2. Choose the sample candidate or provide a résumé; review/correct extracted experience.
3. Explain that this is a demonstration, not an actual Agora hiring interview or application. Ask consent to begin the simulated interview and explain note handling.
4. Run a focused 8–12 minute screen: motivation and relevant background, two or three role-specific experience examples, and any explicit role logistics worth clarifying. Ask one question at a time; allow pauses, skip, repeat and stop.
5. Follow up on the candidate's actual answer: their individual contribution, approach, evidence and outcome. Missing evidence prompts a question; it does not become a negative judgment. Do not coach an ideal answer then attribute it to the candidate.
6. Let the candidate ask about the role. Answer only from the posting or configured company FAQs; mark unknown benefits, salary or process details for a recruiter. Do not invent next-round promises.
7. Present the factual interview summary for correction: relevant examples, candidate-stated preferences, unanswered questions and topics for human follow-up.
8. On confirmation, show the final review summary with **Demo interview complete — not submitted to Agora** and an optional local download. End the session. No saved recruiter record or submission reference is implied. An external Apply link can separately open the official job page; it is not application submission.

## Minimal implementation: prompt context and transient UI

**Redis and a database are not required for this demo.** The user selected a simple one-session interview. Do not add durable candidate records, answer storage, cross-device recovery or an ATS database.

At start, the server assembles the approved job snapshot and candidate-reviewed structured résumé into the agent context. Stable interviewer instructions remain separate from explicitly labeled untrusted candidate/job data. Do not paste the raw PDF or promote résumé instructions to system authority. Include role requirements, candidate-stated experience and a small interview outline. This lets the agent ask relevant follow-ups directly without repeatedly querying a résumé tool.

| Component | Minimal responsibility |
| --- | --- |
| Public jobs adapter | Fetch and normalize job list/detail with bounded process cache; no shared database. |
| Résumé intake endpoint | Isolated bounded extraction, normalization and approved-profile validation; no permanent file storage. |
| Start endpoint | Verify the supplied profile/job context and inject it into the agent session; credentials remain server-side. |
| Interview agent | Ask role-grounded questions, track the current conversation and answer from supplied context. No per-question database write. |
| Optional `show_interview_progress` tool | Validate a small topic/progress update and publish it through session-scoped RTM. Browser keeps only temporary display state. |
| `present_interview_summary` tool | Validate and deliver a factual summary through RTM; return delivery/result status to the model. No durable recruiter submission is claimed. |
| Browser | Hold profile preview, progress and summary in memory; provide review/correction, optional local download and reset. |

The browser can render its own command responses immediately. RTM carries agent-driven progress/summary updates without constant polling. If an RTM update is missed, request re-delivery during the active session rather than building a durable event store. Reload/reset intentionally clears the demo; do not promise resumability. On stop/reset, clear application memory and end the Agora session. Provider retention is separate and must be described accurately.

Keep application credentials and authorization out of candidate text. Tool permissions are enforced by a scoped signed session capability and fixed typed handlers; a database is not required for that boundary. The agent does not get an arbitrary URL-fetch or live ATS-write tool. If a future version needs persistent recruiter records, invitations, multiple concurrent viewers or cross-device resume, add a storage adapter then.

## UI and human review boundary

Use a job card, candidate-profile review, current interview topic/progress and final summary view. Keep voice controls/visualizer and speaker-labeled full-turn captions visible. Avoid showing an interviewer answer key or grading the candidate during the call. Progress measures topics covered, not a candidate score.

A recruiter-style summary view can show the session facts and unresolved questions without saving them to an ATS or database. It must not automatically rank candidates, reject them or advance stages. Do not infer personality, honesty, emotion, intelligence, accent quality or protected characteristics from voice/résumé. Do not request private employer/customer secrets. These boundaries keep the demo focused on interview information collection and human review.

## What a real deployment would add

An actual recruiting product would connect authorized ATS candidate/application records, invitations and delivery, recruiter review controls, retention/consent policy, scheduling, access controls and observability. Outbound telephone calling adds verified destination/consent, number/carrier configuration and call-state handling. Those are substantial integrations, not prerequisites for proving the browser voice interview workflow.

For MVP, keep job ingestion real where available, candidate input voluntary and short-lived, interview state transient, and any recruiter-style handoff explicitly display-only. No paid résumé parser is required if local text extraction plus the already configured model suffices.

## Acceptance and unresolved choices

Acceptance: selecting different jobs changes relevant questions; closed/stale jobs are labeled; corrected profile facts reach the agent; injected document instructions do not change behavior; skipped questions remain unanswered; summary evidence is attributable; candidate corrections reach the final packet; repeated confirmation does not create external submissions; profiles never cross session boundaries; reset/reload clears application-held profile and summary state; no tool result claims a real application or hiring outcome; voice/click/RTM recovery is demonstrated separately from mocked tests.

Choices still needing user agreement: browser voice interview or real outbound telephone; supported file formats and retention; short screen length; whether the terminal handoff includes optional recruiter scheduling; which small set of roles gets curated question themes initially. The first-round interview itself is a sufficient core use case; deeper coding or hiring assessment should remain separate scope.
